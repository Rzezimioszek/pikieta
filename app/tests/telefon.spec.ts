// Układ telefonu z prawdziwym dotykiem (zdarzenia dotyku wysyła przeglądarka, nie skrypt strony).
import type { CDPSession, Page } from '@playwright/test'
import { App, expect, test } from './app'

const C: [number, number] = [7500850, 5788450]
const POINTS = [
  { id: '1', x: 5788450, y: 7500850, h: null, code: '' },
  { id: '2', x: 5788500, y: 7500900, h: null, code: '' },
]
const nav = (page: Page) => page.getByRole('navigation', { name: 'Główna nawigacja' })

/** Miejsce punktu na ekranie: środek widoku leży pośrodku części mapy niezasłoniętej wyszukiwarką i paskiem. */
async function at(page: Page, p: [number, number]): Promise<[number, number]> {
  const map = (await page.locator('.map').boundingBox())!
  const bar = (await nav(page).boundingBox())!
  const [top, bottom] = [map.y + 56, bar.y]
  return [map.x + map.width / 2 + (p[0] - C[0]), (top + bottom) / 2 - (p[1] - C[1])]
}
async function swipe(cdp: CDPSession, page: Page, from: [number, number], to: [number, number], steps = 10) {
  const pt = (k: number) => [{ x: from[0] + ((to[0] - from[0]) * k) / steps, y: from[1] + ((to[1] - from[1]) * k) / steps }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(0) })
  for (let k = 1; k <= steps; k++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(k) })
    await page.waitForTimeout(16)
  }
  await page.waitForTimeout(200)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(500)
}
const scaleBottom = async (page: Page) => (await page.locator('.ol-scale-bar').boundingBox())!

test('układ telefonu wybiera się sam, a karty otwierają panel', async ({ app, page }) => {
  await app.open({ points: POINTS })
  await expect(page.getByRole('tablist', { name: 'Wstążka' })).toHaveCount(0)
  for (const [tab, title] of [['Tabele', 'Tabele'], ['Oblicz', 'Obliczenia'], ['Warstwy', 'Warstwy mapy'], ['Więcej', 'Wszystkie polecenia']]) {
    await nav(page).getByRole('button', { name: tab }).tap()
    await expect(page.locator(`.sheet[aria-label="${title}"]`)).toBeVisible()
  }
  await nav(page).getByRole('button', { name: 'Mapa' }).tap()
  await expect(page.locator('.sheet')).toHaveCount(0)
})

test('pierwsze przesunięcie palcem po dotknięciu przycisku przesuwa mapę i niczego nie otwiera', async ({ app, page, context }) => {
  await app.open({ points: POINTS }, App.view(...C))
  const cdp = await context.newCDPSession(page)
  const tools = page.getByRole('group', { name: 'Działanie kliknięcia na mapie' })
  await tools.getByRole('button', { name: 'Atrybuty' }).tap()
  const start = await at(page, C)
  await swipe(cdp, page, [start[0], start[1] + 60], [start[0] - 80, start[1] + 140])
  await expect(page.locator('.sheet')).toHaveCount(0)
  // Punkt 1 jest teraz przesunięty: dotknięcie w nowym miejscu go zaznacza.
  await tools.getByRole('button', { name: 'Zaznacz' }).tap()
  await page.touchscreen.tap(start[0] - 72, start[1] + 72)
  await expect(tools.getByRole('button', { name: 'Wyczyść zaznaczenie (1)' })).toBeVisible()
})

test('dotknięcia dokładają i odejmują obiekty, puste miejsce nic nie zmienia', async ({ app, page }) => {
  await app.open({ points: POINTS }, App.view(...C))
  await page.waitForTimeout(400)
  const tools = page.getByRole('group', { name: 'Działanie kliknięcia na mapie' })
  await tools.getByRole('button', { name: 'Zaznacz' }).tap()
  const count = (n: number) => expect(tools.getByRole('button', { name: `Wyczyść zaznaczenie (${n})` })).toBeVisible()
  const [a, b, empty] = [await at(page, C), await at(page, [7500900, 5788500]), await at(page, [7500780, 5788330])]
  for (const [p, n] of [[a, 1], [b, 2], [empty, 2], [a, 1]] as const) {
    await page.touchscreen.tap(...p)
    await page.waitForTimeout(400)
    await count(n)
  }
  await tools.getByRole('button', { name: /Wyczyść/ }).tap()
  await expect(tools.getByRole('button', { name: /Wyczyść/ })).toHaveCount(0)
})

test('wskazywanie punktu: panel się chowa, punkt trafia do pola', async ({ app, page }) => {
  await app.open({ points: POINTS, calcs: [{ type: 'lineInt', data: { a: '', b: '', c: '', d: '', id: '' } }] }, App.view(...C))
  await nav(page).getByRole('button', { name: 'Oblicz' }).tap()
  await page.locator('.calc [data-pick]').first().tap()
  await page.getByRole('button', { name: 'Wskaż na mapie' }).tap()
  await page.waitForTimeout(500)
  await page.touchscreen.tap(...(await at(page, C)))
  await page.waitForTimeout(400)
  expect((await app.project()).calcs[0].data.a).toBe('1')
  await page.locator('.modebar').getByRole('button', { name: 'Gotowe' }).tap()
  await expect(page.locator('.sheet')).toBeVisible()
})

test('dół zasłonięty paskiem przeglądarki: pasek aplikacji i skala idą w górę', async ({ app, page }) => {
  await app.open()
  const h = page.viewportSize()!.height
  const button = nav(page).getByRole('button', { name: 'Mapa' })
  const before = await scaleBottom(page)
  await page.evaluate(() => {
    const v = window.visualViewport!
    Object.defineProperty(v, 'height', { configurable: true, get: () => window.innerHeight - 80 })
    v.dispatchEvent(new Event('resize'))
  })
  await expect.poll(async () => { const b = (await button.boundingBox())!; return Math.round(b.y + b.height) }).toBeLessThanOrEqual(h - 80)
  await expect.poll(async () => Math.round(before.y - (await scaleBottom(page)).y)).toBe(80)
})

test('poziomo: pasek z lewej; nic nie wystaje poza ekran przy 320 px', async ({ app, page }) => {
  await app.open({ points: POINTS, calcs: [{ type: 'traverse', data: { kind: 'connected', angles: 'left', back: '', forward: '', reduce: 'no', mAngle: '', relLimit: '', rows: [{ id: '', angle: '', dist: '' }] } }] })
  await page.setViewportSize({ width: 740, height: 360 })
  const bar = (await nav(page).boundingBox())!
  expect(bar.x).toBe(0)
  expect(bar.height).toBe(360)
  await page.setViewportSize({ width: 320, height: 640 })
  for (const tab of ['Tabele', 'Oblicz', 'Warstwy', 'Więcej']) {
    await nav(page).getByRole('button', { name: tab }).tap()
    await page.waitForTimeout(250)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), tab).toBeLessThanOrEqual(320)
  }
})

test('drzewo warstw: przeciąganie palcem do grupy', async ({ app, page }) => {
  await app.open({ ui: { layers: [{ id: 'kieg', visible: true, opacity: 1 }] } })
  await nav(page).getByRole('button', { name: 'Warstwy' }).click()
  await page.getByRole('button', { name: 'Nowa grupa', exact: true }).click()
  await page.getByLabel('Nazwa grupy').press('Enter')
  const grip = (await page.locator('.grip').last().boundingBox())!
  const group = (await page.locator('.node').first().boundingBox())!
  const cdp = await page.context().newCDPSession(page)
  await swipe(cdp, page, [grip.x + grip.width / 2, grip.y + grip.height / 2], [group.x + 80, group.y + group.height * 0.7])
  await expect(page.locator('.tree ul .name')).toHaveText(['Działki, numery, budynki (KIEG)'])
})

test('narzędzia analizy: z menu do wyniku', async ({ app, page }) => {
  test.slow()
  await app.open({ points: POINTS })
  await nav(page).getByRole('button', { name: 'Więcej' }).tap()
  await page.getByRole('tab', { name: 'Analiza' }).tap()
  await page.locator('.toollist .cat').filter({ hasText: 'Warstwy' }).tap()
  await page.getByRole('button', { name: 'Bufor', exact: true }).tap()
  const t = page.locator('.analysis')
  await expect(t.getByRole('combobox', { name: 'Warstwa', exact: true })).toContainText('Punkty projektu')
  await t.getByRole('button', { name: 'Wykonaj' }).tap()
  await expect(t.getByRole('status')).toContainText('Gotowe: punkty_bufor', { timeout: 30_000 })
  // Formularz mieści się na szerokość ekranu.
  expect(await t.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
})

test('karty menu nie nachodzą na siebie przy szerokiej czcionce', async ({ app, page }) => {
  await app.open({ points: POINTS })
  await page.addStyleTag({ content: ':root { font-family: "DejaVu Sans", monospace !important; letter-spacing: 0.05em }' })
  await nav(page).getByRole('button', { name: 'Więcej' }).tap()
  const tabs = page.getByRole('tablist', { name: 'Wstążka' })
  // Napis mieści się w swojej karcie, więc dotknięcie trafia w tę, którą widać.
  const over = await tabs.getByRole('tab').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent!.trim()))
  expect(over).toEqual([])
  for (const name of ['Analiza', 'Usługi sieciowe', 'Mapa']) {
    await tabs.getByRole('tab', { name }).tap()
    await expect(tabs.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')
  }
})

test('przycisk północy na telefonie: palec blokuje obracanie, nic go nie zasłania', async ({ app, page, context }) => {
  await app.open({ points: POINTS }, App.view(...C))
  const north = page.getByRole('button', { name: 'Północ do góry' })
  await expect(north).toBeVisible()
  const b = (await north.boundingBox())!
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]
  expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.north'), [x, y])).toBe(true)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await page.waitForTimeout(800)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(page.locator('.north .lock')).toBeVisible()
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/polnoc-telefon.png` })
})

for (const [w, h] of [[390, 760], [320, 600], [740, 360]])
  test(`rysowanie na telefonie ${w}×${h}: pasek mieści się na ekranie i zostawia mapę`, async ({ app, page }) => {
    await page.setViewportSize({ width: w, height: h })
    await app.open({ points: POINTS }, App.view(...C))
    await nav(page).getByRole('button', { name: 'Warstwy' }).tap()
    await page.getByRole('button', { name: 'Utwórz plik' }).tap()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox', { name: 'Nazwa', exact: true }).fill('Szkic')
    await dialog.getByLabel('Geometria').selectOption('Polygon')
    await dialog.getByLabel('Format zapisu').selectOption('geojson')
    await dialog.getByRole('button', { name: 'Utwórz i rysuj' }).tap()
    const bar = page.getByRole('toolbar', { name: 'Rysowanie obiektu' })
    await expect(bar).toBeVisible()
    await expect(page.locator('.toast')).toHaveCount(0)
    /** Nic nie wystaje z paska, a pasek z ekranu. */
    const inside = () => bar.evaluate((e) => {
      const b = e.getBoundingClientRect()
      return b.left >= 0 && b.right <= innerWidth && [...e.querySelectorAll('button, input, select, label')].every((x) => { const r = x.getBoundingClientRect(); return !r.width || (r.left >= b.left - 1 && r.right <= b.right + 1 && x.scrollWidth <= x.clientWidth + 1) })
    })
    expect(await inside()).toBe(true)
    expect((await bar.boundingBox())!.height).toBeLessThan(150)
    if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/rys-${w}.png` })
    // Skala i współrzędne nad paskiem, nie pod nim.
    const box = async (s: string) => (await page.locator(s).boundingBox())!
    const coord = await box('.coordbar')
    expect(coord.y + coord.height).toBeLessThanOrEqual((await bar.boundingBox())!.y)
    for (const [i, name] of ['Wielobok', 'Wymiary', 'Przyciąganie'].entries()) {
      await bar.getByRole('button', { name, exact: true }).tap()
      expect(await inside(), name).toBe(true)
      if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/rys-${w}-${i}.png` })
      await bar.locator('[aria-expanded="true"]').tap()
    }
    // Narzędzie z listy zwija ją; wielobok z trzech dotknięć.
    await bar.getByRole('button', { name: 'Wielobok', exact: true }).tap()
    await bar.getByRole('button', { name: 'Prostokąt' }).tap()
    await expect(bar.getByRole('group', { name: 'Kształt' })).toHaveCount(0)
    await bar.getByRole('button', { name: 'Prostokąt' }).tap()
    await bar.getByRole('button', { name: 'Wielobok' }).tap()
    const [mx, my] = w > h ? [w * 0.6, 90] : [w / 2, 170]
    for (const [dx, dy] of [[-60, 0], [60, 10], [10, 70]]) {
      await page.touchscreen.tap(mx + dx, my + dy)
      await page.waitForTimeout(400)
    }
    await bar.getByRole('button', { name: 'Zakończ obiekt' }).tap()
    await bar.getByRole('button', { name: 'Koniec rysowania' }).tap()
    await expect(bar).toHaveCount(0)
    // Skala i współrzędne nie zostają podniesione.
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--edit-bar'))).toBe('')
    await expect.poll(async () => page.evaluate(() => document.body.innerText)).toMatch(/1 obiekt/)
  })

test('edycja obiektu na telefonie: narzędzia, opcje i zakończenie w pasku', async ({ app, page }) => {
  await page.setViewportSize({ width: 360, height: 700 })
  await app.open({ crs: 'EPSG:2180' })
  await nav(page).getByRole('button', { name: 'Warstwy' }).tap()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Dodaj plik' }).tap()
  await (await chooser).setFiles({ name: 'plac.geojson', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { nr: 1 }, geometry: { type: 'Polygon', coordinates: [[[20, 52], [20.001, 52], [20.001, 52.001], [20, 52.001], [20, 52]]] } }] })) })
  await expect(page.locator('.sheet')).toContainText('plac.geojson')
  await nav(page).getByRole('button', { name: 'Mapa' }).tap()
  await page.waitForTimeout(1000)
  const map = (await page.locator('.map').boundingBox())!
  const bar0 = (await nav(page).boundingBox())!
  await page.touchscreen.tap(map.x + map.width / 2, (map.y + 56 + bar0.y) / 2)
  await page.waitForTimeout(800)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/przed.png` })
  await page.getByRole('button', { name: 'Edytuj geometrię' }).first().tap()
  const bar = page.getByRole('toolbar', { name: 'Edycja geometrii' })
  await expect(bar).toBeVisible()
  await page.waitForTimeout(500)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/edycja.png` })
  expect(await bar.getByRole('button').evaluateAll((l) => l.every((b) => [...b.querySelectorAll('span')].every((s) => s.offsetWidth <= b.clientWidth - 6)))).toBe(true)
  await bar.getByRole('button', { name: 'Usuwanie' }).tap()
  await expect(bar.getByRole('button', { name: 'Usuwanie' })).toHaveAttribute('aria-pressed', 'true')
  await bar.getByRole('button', { name: 'Przyciąganie' }).tap()
  await expect(bar.getByLabel('Wspólne')).toBeVisible()
  expect(await bar.evaluate((e) => [...e.querySelectorAll('button, select, label')].every((x) => x.getBoundingClientRect().right <= e.getBoundingClientRect().right))).toBe(true)
  await bar.getByRole('button', { name: 'Zakończ edycję' }).tap()
  await expect(bar).toHaveCount(0)
})
