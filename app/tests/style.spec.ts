// Style i etykiety warstw z plików: kategorie, przedziały, reguły, filtr, kalkulator pól, QML i SLD z QGIS.
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'

const C: [number, number] = [7500900, 5788450]
/** Środki dwóch działek testowych (boki 100 m), poza etykietą. */
const [A, B]: [number, number][] = [[7500820, 5788430], [7500980, 5788470]]

test.beforeEach(async ({ app, page }) => {
  await app.open({}, App.view(...C))
  await app.loadLayer('dzialki.geojson')
  await app.classes()
  await page.getByPlaceholder(/Działka, adres/).fill(App.view(...C, 0.5))
  await page.getByPlaceholder(/Działka, adres/).press('Enter')
  await page.waitForTimeout(300)
  await page.getByRole('tab', { name: 'Styl', exact: true }).click()
})

/** Kolor piksela mapy w podanym miejscu, `r,g,b`. */
async function color(app: App, p: [number, number]): Promise<string> {
  const [x, y] = await app.at(C, p, 0.5)
  const shot = await app.page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 } })
  return app.page.evaluate(async (src) => {
    const img = new Image()
    img.src = src
    await img.decode()
    const c = document.createElement('canvas')
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)].join(',')
  }, `data:image/png;base64,${shot.toString('base64')}`)
}
const near = (want: number[], tolerance = 3) => (got: string) => got.split(',').every((v, i) => Math.abs(Number(v) - want[i]) <= tolerance)
async function expectColor(app: App, p: [number, number], want: number[], tolerance = 3) {
  await expect.poll(async () => near(want, tolerance)(await color(app, p)) || (await color(app, p)), { message: `kolor ${want}` }).toBe(true)
}
const expr = async (page: Page, label: string, text: string) => {
  const box = page.getByRole('textbox', { name: label, exact: true })
  await box.fill(text)
  await box.press('Enter')
}
/** Styl zapisany w projekcie. */
async function savedStyle(app: App) {
  const f = await app.save(() => app.page.keyboard.press('Control+s'))
  const layer = JSON.parse(f.bytes.toString('utf8')).gml[0]
  return Object.values(layer.styles ?? {})[0] as { kind: string; expr: string; classes: { label: string; value?: string; filter?: string; symbol: Record<string, unknown> }[]; breaks: number[]; label: Record<string, unknown>; other: { on: boolean }; minScale: number; maxScale: number; base: Record<string, unknown> }
}

test('kategorie: kolory na mapie, wyłączenie klasy, przeładowanie, wygląd automatyczny', async ({ app, page }) => {
  await page.getByRole('radio', { name: 'Kategorie' }).click()
  await expr(page, 'Wyrażenie stylu', '"idDzialki"')
  await expect(page.getByLabel(/^Nazwa klasy/)).toHaveCount(2)
  // 78, 121, 167 z kryciem 0,75 na białym tle i druga barwa zestawu.
  await expectColor(app, A, [122, 155, 189])
  await expectColor(app, B, [245, 170, 96])
  await page.getByLabel(/^Pokaż klasę: 999999_9.0101.12\/1/).first().uncheck()
  await expectColor(app, A, [255, 255, 255])
  await app.reload()
  await app.layers()
  await expect(page.getByRole('list', { name: 'Legenda: dzialki.geojson' }).getByRole('checkbox')).toHaveCount(2)
  await app.openLayer('dzialki.geojson')
  await page.getByRole('tab', { name: 'Styl', exact: true }).click()
  await page.getByRole('button', { name: 'Domyślny' }).click()
  await expect(page.getByText('Wygląd automatyczny.')).toBeVisible()
})

test('przedziały z pola powierzchni i zmiana granicy', async ({ app, page }) => {
  await page.getByRole('radio', { name: 'Przedziały' }).click()
  await page.getByLabel('Podział').selectOption('equal')
  await page.getByLabel('Klas', { exact: true }).fill('2')
  await expr(page, 'Wyrażenie stylu', '$x')
  await expect(page.getByLabel(/^Nazwa klasy/)).toHaveCount(2)
  const s = await savedStyle(app)
  expect(s.breaks.map(Math.round)).toEqual([7500850, 7500900, 7500950])
  // Paleta „blues”: skrajne barwy z kryciem 0,75.
  await expectColor(app, A, [243, 247, 255], 4)
  await expectColor(app, B, [70, 124, 181], 4)
})

test('filtr ukrywa obiekty na mapie i w tabeli, błąd jest opisany', async ({ app, page }) => {
  const filter = page.getByRole('textbox', { name: 'Filtr warstwy' })
  await filter.fill('"idDzialki" like ')
  await expect(page.getByText('Wyrażenie urywa się na końcu.')).toBeVisible()
  await expr(page, 'Filtr warstwy', `"idDzialki" like '%/2'`)
  await expect(page.getByText('ukrywa 1 obiektów')).toBeVisible()
  await expectColor(app, A, [255, 255, 255])
  await expect(page.locator('.tframe footer')).toContainText('widoczne: 1')
  await filter.fill('"nie_ma" = 1')
  await expect(page.getByText('Nie ma pola: nie_ma')).toBeVisible()
})

test('etykieta z wyrażenia i skala', async ({ app, page }) => {
  await page.getByRole('checkbox', { name: 'Etykiety' }).check()
  await expr(page, 'Wyrażenie etykiety', "'█████'")
  await page.getByLabel('Kolor', { exact: true }).fill('#ff0000')
  await expectColor(app, [7500850, 5788450], [255, 0, 0], 20)
  await page.getByLabel('Widoczne od skali 1:').fill('1000')
  await page.getByLabel('Widoczne od skali 1:').press('Enter')
  // Bez etykiety zostaje symbol automatyczny.
  await expectColor(app, [7500850, 5788450], [239, 250, 255], 5)
})

test('kalkulator: nowe pole, cofnięcie i ponowne otwarcie', async ({ app, page }) => {
  await page.getByRole('button', { name: 'Kalkulator pól' }).click()
  const dlg = page.getByRole('dialog')
  await dlg.getByLabel('Nazwa').fill('pow')
  await expr(page, 'Wyrażenie', 'round($area)')
  await expect(dlg.getByText('= 10000')).toBeVisible()
  await dlg.getByRole('button', { name: 'Oblicz' }).click()
  await app.toast(/Pole pow: zmieniono 2 obiektów/)
  const head = page.locator('.tframe').getByRole('columnheader', { name: 'pow', exact: true })
  await expect(head).toBeVisible()
  await expect(page.locator('.tframe')).toContainText('10000')
  await page.keyboard.press('Control+z')
  await expect(head).toHaveCount(0)
  await page.keyboard.press('Control+y')
  await expect(head).toBeVisible()
  await app.reload()
  await app.openLayer('dzialki.geojson')
  await expect(head).toBeVisible()
  await expect(page.locator('.tframe')).toContainText('10000')
})

const style = (n: string) => fileURLToPath(new URL(`./data/style/${n}`, import.meta.url))
async function load(page: Page, n: string) {
  const c = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj styl' }).click()
  await (await c).setFiles(style(n))
}

test('QML: kategorie, etykiety i zakres skal', async ({ app, page }) => {
  await load(page, 'kategorie.qml')
  await expectColor(app, A, [255, 0, 0])
  await expectColor(app, B, [127, 127, 255])
  const s = await savedStyle(app)
  expect(s.classes.map((c) => [c.label, c.value])).toEqual([['pierwsza', '999999_9.0101.12/1'], ['druga', '999999_9.0101.12/2'], ['druga', 'inna'], ['reszta', '']])
  expect(s.classes[1].symbol).toMatchObject({ fill: '#0000ff', stroke: '#141e28', dash: 'dash', width: 1.9 })
  // 12 punktów to 16 pikseli, 1 mm otoczki to 3,8 piksela.
  expect(s.label).toMatchObject({ on: true, expr: `upper("idDzialki") || '!'`, size: 16, color: '#006400', halo: 3.8, haloColor: '#ffff00' })
  expect([s.minScale, s.maxScale]).toEqual([100, 50000])
})

test('QML: przedziały i reguły, uwagi o uproszczeniach', async ({ app, page }) => {
  await load(page, 'przedzialy.qml')
  await expect(page.locator('.notes')).toContainText('wzór wypełnienia „b_diagonal”')
  let s = await savedStyle(app)
  expect(s).toMatchObject({ kind: 'ranges', expr: 'poleEwidencyjne * 2', breaks: [0, 2, 10] })
  await expectColor(app, A, [255, 255, 0])
  await load(page, 'reguly.qml')
  await expect(page.locator('.notes')).toContainText('kształt „star”')
  s = await savedStyle(app)
  // Reguły późniejsze rysują się w QGIS na wierzchu, więc tu są pierwsze.
  expect(s.classes.map((c) => c.label)).toEqual(['reszta', 'trójka', 'większe'])
  expect(s.classes[1].filter).toBe('("nr" > 1) AND ("nr" = 3)')
  expect(s.classes[2].symbol).toMatchObject({ shape: 'diamond', fill: '#00c800' })
  await expect(page.locator('.style .err')).toContainText(['Nie ma pola: nr'])
})

test('SLD: te same style co w QML', async ({ app, page }) => {
  await load(page, 'kategorie.sld')
  await expectColor(app, A, [255, 0, 0])
  let s = await savedStyle(app)
  expect(s.classes.map((c) => c.label)).toContain('pierwsza')
  // Skale 1:100 i 1:50 000 liczone w SLD dla piksela 0,28 mm.
  expect([s.minScale, s.maxScale]).toEqual([106, 52913])
  await load(page, 'linia.sld')
  await expect(page.getByRole('radio', { name: 'Jeden symbol' })).toBeChecked()
  s = await savedStyle(app)
  expect(s.kind).toBe('one')
  expect(s.base).toMatchObject({ stroke: '#0a141e', fill: null, dash: 'dot' })
  // Uszkodzony plik zostawia styl bez zmian.
  const c = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj styl' }).click()
  await (await c).setFiles({ name: 'zly.sld', mimeType: 'text/xml', buffer: Buffer.from('<StyledLayerDescriptor><a>') })
  await app.toast(/Nie udało się wczytać zly\.sld/)
  expect((await savedStyle(app)).base).toEqual(s.base)
})

test('zestaw kształtów punktów rysuje się bez błędów', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.getByRole('radio', { name: 'Jeden symbol' }).click()
  for (const s of ['square', 'diamond', 'triangle', 'cross', 'x', 'circle']) await page.getByLabel('Kształt punktu').selectOption(s)
  await page.waitForTimeout(300)
  expect(errors).toEqual([])
})

