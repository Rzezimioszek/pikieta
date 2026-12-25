// Narzędzia analizy: formularz z rejestru, wynik jako warstwa, historia i ponowienie. Liczby jak w QGIS
// (`crates/pikieta-tools/tests/data/wzor.json`).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { App, expect, test } from './app'

const WANT = JSON.parse(readFileSync(fileURLToPath(new URL('../../crates/pikieta-tools/tests/data/wzor.json', import.meta.url)), 'utf8'))
const VIEW = App.view(637240, 486760, 1, 2180)
const RESULT = { timeout: 20_000 }
// Moduł narzędzi (5 MB) kompiluje się w każdym teście od nowa.
test.slow()

async function start(app: App, ...layers: string[]) {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  for (const l of layers) {
    await app.loadLayer(l)
    await expect(app.page.locator('strong.title')).toHaveText(l)
    await app.classes()
  }
}
async function open(app: App, name: string) {
  await app.tab('Analiza')
  await app.page.locator('#ribbon-panel').getByRole('button', { name: 'Wszystkie', exact: true }).click()
  await app.page.getByLabel('Szukaj narzędzia').fill(name)
  await app.page.locator('.analysis button.item').first().click()
  await expect(app.page.locator('.analysis h3')).toHaveText(name)
}

test('działki w strefie 50 m od gazociągu z powierzchnią', async ({ app, page }) => {
  await start(app, 'grunty.fgb', 'gaz.fgb')
  const t = page.locator('.analysis')
  const run = () => t.getByRole('button', { name: 'Wykonaj' }).click()

  await open(app, 'Bufor')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'gaz.fgb' })
  await t.getByLabel('Odległość [m]').fill('50')
  await t.getByLabel('Odcinków na ćwierć okręgu').fill('64')
  await t.getByLabel('Połącz w jeden obszar').check()
  await run()
  await expect(t.getByRole('status')).toContainText('Gotowe: gaz_bufor', RESULT)

  await open(app, 'Przycięcie')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await t.getByRole('combobox', { name: 'Warstwa obszaru', exact: true }).selectOption({ label: 'gaz_bufor' })
  await run()
  await expect(t.getByRole('status')).toContainText(`obiektów: ${WANT.wybierz_odleglosc.length}`, RESULT)

  await open(app, 'Powierzchnia i długość')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty_przytnij' })
  await run()
  await expect(t.getByRole('status')).toContainText('grunty_przytnij_pomiary', RESULT)
  await t.getByRole('button', { name: 'Pokaż warstwę' }).click()
  await expect(page.locator('strong.title')).toHaveText('grunty_przytnij_pomiary')
  expect(await app.classes()).toEqual({ grunty_przytnij_pomiary: WANT.wybierz_odleglosc.length })
  await expect(page.locator('.tframe').getByRole('columnheader', { name: 'pow_m2' })).toBeVisible()

  // Historia pamięta wszystkie trzy kroki, także po przeładowaniu; ponowienie daje nową warstwę.
  await app.reload()
  await app.openLayer('grunty_przytnij_pomiary')
  await app.classes()
  await app.tab('Analiza')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Historia', exact: true }).click()
  await expect(t.locator('.log li')).toHaveCount(3)
  const first = t.locator('.log li').last()
  await expect(first).toContainText('Odległość [m]: 50; Połącz w jeden obszar: tak')
  await first.getByRole('button', { name: 'Ponów' }).click()
  await app.toast(/Bufor: gotowe, warstwa gaz_bufor/)
  await expect(t.locator('.log li')).toHaveCount(4)
  await first.getByRole('button', { name: 'Zmień parametry' }).click()
  await expect(t.getByLabel('Odległość [m]')).toHaveValue('50')
})

test('tylko zaznaczone, błędy w formularzu, pola drugiej warstwy', async ({ app, page }) => {
  await start(app, 'grunty.fgb', 'gaz.fgb')
  const t = page.locator('.analysis')
  await page.getByRole('tab', { name: 'grunty.fgb' }).click()
  await page.locator('tbody tr:not(.spacer)').nth(0).locator('td').first().click()
  await open(app, 'Centroidy')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await t.getByLabel('tylko zaznaczone (1)').check()
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('obiektów: 1,', RESULT)

  await open(app, 'Bufor')
  await t.getByLabel('Odległość [m]').fill('abc')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('alert')).toHaveText('Odległość [m]: to nie jest liczba.')

  await open(app, 'Wybór po położeniu')
  await expect(t.getByLabel('Odległość [m]')).toHaveCount(0)
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await t.getByRole('combobox', { name: 'Druga warstwa', exact: true }).selectOption({ label: 'gaz.fgb' })
  await t.getByRole('combobox', { name: 'Obiekt warstwy względem drugiej', exact: true }).selectOption('odleglosc')
  await expect(t.getByRole('button', { name: 'Wykonaj' })).toBeDisabled()
  await t.getByLabel('Odległość [m]').fill('50')
  // Zaznaczenie z poprzedniego kroku nie ogranicza, dopóki się go nie wybierze.
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText(`obiektów: ${WANT.wybierz_odleglosc.length}`, RESULT)

  await open(app, 'Złączenie po polu')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'gaz.fgb' })
  await t.getByRole('combobox', { name: 'Druga warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await expect(t.getByRole('combobox', { name: 'Pole warstwy', exact: true }).locator('option')).toHaveText(['wybierz', 'dn', 'szer'])
  await expect(t.getByRole('checkbox', { name: 'numer' })).toBeVisible()
})

test('zapytanie SQL i punkty projektu z rastrem', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', points: [{ id: 'A', x: 486750, y: 637200, h: null, code: 'x' }, { id: 'B', x: 1, y: 1, h: null, code: '' }] }, VIEW)
  await app.loadLayer('grunty.fgb')
  await app.classes()
  const t = page.locator('.analysis')
  await open(app, 'Zapytanie SQL')
  await expect(t.locator('code')).toHaveText('grunty')
  await t.getByLabel('Zapytanie').fill('SELECT obreb, COUNT(*) AS n FROM grunty GROUP BY obreb')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('obiektów: 3', RESULT)
  await t.getByLabel('Zapytanie').fill('SELECT x FROM inna')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('alert')).toContainText('Warstwy: grunty')

  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Dodaj plik' }).click(), 'teren.tif')
  await expect(page.locator('strong.title')).toHaveText('teren.tif')
  await open(app, 'Wartości rastra w punktach')
  await t.getByRole('combobox', { name: 'Warstwa punktów', exact: true }).selectOption({ label: 'Punkty projektu' })
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('Punkty poza rastrem albo bez danych: 1', RESULT)

  // Raster z warstwy na siatce drugiego rastra trafia do kalkulatora.
  await open(app, 'Warstwa na raster')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await t.getByRole('combobox', { name: 'Siatka jak w rastrze', exact: true }).selectOption({ label: 'teren.tif' })
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('grunty_rasteryzuj.tif', RESULT)
  await open(app, 'Kalkulator rastrów')
  await t.getByRole('checkbox', { name: /teren\.tif/ }).check()
  await expect(t.locator('.checks')).toContainText('A = grunty_rasteryzuj.tif')
  await expect(t.locator('.checks')).toContainText('B = teren.tif')
  await t.getByLabel('Wyrażenie').fill('B * A')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(t.getByRole('status')).toContainText('kalkulator_rastrow.tif', RESULT)
})

test('narzędzie dla kilku warstw naraz', async ({ app, page }) => {
  await start(app, 'grunty.fgb', 'gaz.fgb')
  const t = page.locator('.analysis')
  await open(app, 'Powierzchnia i długość')
  await t.getByLabel('Osobno dla kilku warstw').check()
  await expect(t.locator('.checks').getByRole('checkbox')).toHaveCount(2)
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  const s = t.getByRole('status').filter({ hasText: 'Gotowe warstwy' })
  await expect(s).toContainText('Gotowe warstwy: 2', RESULT)
  await expect(s.getByRole('button')).toHaveText([/gaz_pomiary/, /grunty_pomiary/])
  // Błąd jednej warstwy nie zatrzymuje drugiej: pole jest tylko w pierwszej.
  await open(app, 'Wybór wyrażeniem')
  await t.getByLabel('Osobno dla kilku warstw').check()
  for (const n of ['gaz_pomiary', 'grunty_pomiary']) await t.getByRole('checkbox', { name: n }).uncheck()
  await t.getByRole('textbox', { name: 'Warunek' }).fill('"dn" > 100')
  await t.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(s).toContainText('Gotowe warstwy: 1', RESULT)
  await expect(s).toContainText('nie ma pola dn')
})

test('model z historii: ustawienia, plik i ponowne wczytanie', async ({ app, page }) => {
  await start(app, 'grunty.fgb', 'gaz.fgb')
  const t = page.locator('.analysis')
  const run = () => t.getByRole('button', { name: 'Wykonaj' }).click()
  await open(app, 'Bufor')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'gaz.fgb' })
  await t.getByLabel('Odległość [m]').fill('50')
  await t.getByLabel('Odcinków na ćwierć okręgu').fill('64')
  await t.getByLabel('Połącz w jeden obszar').check()
  await run()
  await expect(t.getByRole('status')).toContainText('gaz_bufor', RESULT)
  await open(app, 'Przycięcie')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await t.getByRole('combobox', { name: 'Warstwa obszaru', exact: true }).selectOption({ label: 'gaz_bufor' })
  await run()
  await expect(t.getByRole('status')).toContainText('grunty_przytnij', RESULT)

  await app.tab('Analiza')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Historia', exact: true }).click()
  await t.getByRole('button', { name: 'Utwórz model' }).click()
  await t.getByRole('checkbox', { name: 'Bufor' }).check()
  await t.getByRole('checkbox', { name: 'Przycięcie' }).check()
  await t.getByRole('button', { name: 'Dalej (2)' }).click()
  await t.getByLabel('Nazwa modelu').fill('Działki przy gazociągu')
  await t.getByRole('textbox', { name: 'Warstwa gaz' }).fill('Gazociąg')
  await expect(t.locator('ol li').nth(1)).toContainText('Dane: grunty, wynik kroku 1')
  await t.getByRole('checkbox', { name: 'Odległość [m]: 50' }).check()
  await t.getByRole('button', { name: 'Zapisz model' }).click()
  await expect(t.locator('h3').first()).toHaveText('Działki przy gazociągu')

  await t.getByRole('combobox', { name: 'Gazociąg', exact: true }).selectOption({ label: 'gaz.fgb' })
  await t.getByRole('combobox', { name: 'grunty', exact: true }).selectOption({ label: 'grunty.fgb' })
  await expect(t.getByLabel('Odległość [m]')).toHaveValue('50')
  await run()
  await expect(t.getByRole('status')).toContainText(`obiektów: ${WANT.wybierz_odleglosc.length}`, RESULT)
  await t.getByLabel('Odległość [m]').fill('0')
  await run()
  await expect(t.getByRole('alert')).toContainText('Krok 1 (Bufor)', RESULT)

  const f = await app.save(() => t.getByRole('button', { name: 'Zapisz do pliku' }).click())
  expect(f.name).toBe('dzialki_przy_gazociagu.json')
  const m = JSON.parse(f.bytes.toString())
  expect(m.params.map((p: { name: string }) => p.name)).toEqual(['gaz', 'grunty', 'odleglosc'])
  expect(m.steps[1].values.maska).toEqual({ step: 1 })

  // Usunięty model wraca z pliku.
  page.once('dialog', (d) => d.accept())
  await t.getByRole('button', { name: 'Usuń model' }).click()
  await expect(t.getByRole('button', { name: /Działki przy gazociągu/ })).toHaveCount(0)
  const chooser = page.waitForEvent('filechooser')
  await t.getByRole('button', { name: 'Wczytaj model z pliku' }).click()
  await (await chooser).setFiles({ name: f.name, mimeType: 'application/json', buffer: f.bytes })
  await expect(t.locator('h3').first()).toHaveText('Działki przy gazociągu')
  await app.reload()
  await app.tab('Analiza')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Wszystkie', exact: true }).click()
  await expect(t.getByRole('button', { name: /Działki przy gazociągu/ })).toBeVisible()
})

test('zmiana układu, topologia i interpolacja', async ({ app, page }) => {
  await start(app, 'grunty.fgb')
  const t = page.locator('.analysis')
  const run = () => t.getByRole('button', { name: 'Wykonaj' }).click()
  await open(app, 'Zmiana układu')
  await t.getByLabel('Układ wyniku').fill('2178')
  await run()
  await expect(t.getByRole('status')).toContainText('grunty_zmien_uklad', RESULT)
  await open(app, 'Kontrola topologii')
  await t.getByRole('combobox', { name: 'Warstwa wieloboków', exact: true }).selectOption({ label: 'grunty.fgb' })
  await run()
  await expect(t.getByRole('alert')).toHaveText('Nie znaleziono żadnych błędów.', RESULT)
  await open(app, 'Centroidy')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await run()
  await expect(t.getByRole('status')).toContainText('grunty_centroidy', RESULT)
  await open(app, 'Interpolacja z punktów')
  await t.getByRole('combobox', { name: 'Warstwa punktów', exact: true }).selectOption({ label: 'grunty_centroidy' })
  await t.getByRole('combobox', { name: 'Wartość z pola', exact: true }).selectOption('cena')
  await t.getByLabel('Komórka [m]').fill('5')
  await run()
  await expect(t.getByRole('status')).toContainText('grunty_centroidy_interpoluj.tif', RESULT)
})

test('siatka trójkątów z warstwy punktowej, z linią nieciągłości albo bez', async ({ app, page }) => {
  const [e, n] = [637240, 486760]
  // Siatka 5 × 5 punktów co 10 m, wysokość tylko w polu H; linia bez wysokości między punktami.
  const pts = Array.from({ length: 25 }, (_, i) => ({ type: 'Feature', properties: { nr: i + 1, H: 100 + (i % 5) }, geometry: { type: 'Point', coordinates: [e + (i % 5) * 10, n + Math.floor(i / 5) * 10] } }))
  const line = [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[e + 3, n + 4], [e + 37, n + 31]] } }]
  const fc = (features: object[]) => Buffer.from(JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:2180' } }, features }))
  await app.open({ crs: 'EPSG:2180', points: [[0, 0, 5], [30, 0, 6], [0, 30, 7]].map(([x, y, h], i) => ({ id: `${i + 1}`, x: n + y, y: e + x, h, code: '' })) })
  const panel = await app.layers()
  const chooser = page.waitForEvent('filechooser')
  await panel.getByRole('button', { name: 'Dodaj plik' }).click()
  await (await chooser).setFiles([
    { name: 'skarpa.geojson', mimeType: 'application/json', buffer: fc(line) },
    { name: 'pikiety.geojson', mimeType: 'application/json', buffer: fc(pts) },
  ])
  await expect(page.locator('strong.title')).toHaveText('pikiety.geojson')
  await page.getByRole('button', { name: 'Utwórz siatkę (TIN)…' }).click()
  // Warstwa i pole z wysokością są już wybrane, a linie nieciągłości puste, bo są opcjonalne.
  const form = page.locator('.window')
  await expect(form.getByLabel('Wysokość z pola')).toHaveValue('H')
  await expect(form.getByLabel('Linie nieciągłości')).toHaveValue('')
  await form.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(form).toContainText('32')
  await form.getByLabel('Linie nieciągłości').selectOption({ label: 'skarpa.geojson' })
  await form.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(form).toContainText('wysokość policzono z sąsiednich punktów: 2')
  // Punkty projektu: wysokość H bez wybierania pola.
  await form.getByLabel('Warstwa punktów').selectOption({ label: 'Punkty projektu' })
  await form.getByLabel('Linie nieciągłości').selectOption('')
  await form.getByRole('button', { name: 'Wykonaj' }).click()
  await expect(form).not.toContainText('nieciągłości, którym')
  await expect(form.getByRole('alert')).toHaveCount(0)
})
