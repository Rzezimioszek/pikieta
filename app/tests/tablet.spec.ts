// Tablet: klawiatura ekranowa nie zmienia układu, a pionowo działa układ z mapą na całą szerokość.
import { App, expect, test } from './app'
import { isLandscape, isPhone, withoutKeyboard } from '../src/lib/device'

test('układ z rozmiaru okna i wskaźnika', () => {
  expect(isPhone(1280, 752, true)).toBe(false) // tablet poziomo
  expect(isPhone(800, 1180, true)).toBe(true) // tablet pionowo
  expect(isPhone(800, 1180, false)).toBe(false) // wąskie okno na komputerze
  expect([isPhone(915, 360, true), isLandscape(915, 360, true)]).toEqual([true, true]) // telefon poziomo
  expect([isPhone(390, 780, false), isLandscape(390, 780, true)]).toEqual([true, false])
})

test('rozmiar bez klawiatury ekranowej', () => {
  const real = withoutKeyboard({ w: 1280, h: 752 })
  expect(real({ w: 1280, h: 380 }, true, 800).h).toBe(752) // klawiatura
  expect(real({ w: 1280, h: 330 }, true, 800).h).toBe(752) // wyższa klawiatura
  expect(real({ w: 1280, h: 500 }, false, 800).h).toBe(752) // chowa się po opuszczeniu pola
  expect(real({ w: 1280, h: 752 }, false, 800).h).toBe(752)
  expect(real({ w: 1280, h: 380 }, false, 800).h).toBe(380) // okno naprawdę niższe, np. podzielony ekran
  expect(real({ w: 1280, h: 752 }, false, 800).h).toBe(752)
  expect(real({ w: 1280, h: 380 }, true, 800).h).toBe(752)
  expect(real({ w: 800, h: 800 }, true, 1280)).toEqual({ w: 800, h: 1160 }) // obrót z otwartą klawiaturą
  expect(real({ w: 800, h: 1230 }, false, 1280).h).toBe(1230)
})

test.describe('na ekranie dotykowym', () => {
  test.use({ viewport: { width: 1280, height: 752 }, hasTouch: true, isMobile: true })

  test('poziomo: pole nie traci fokusu, gdy klawiatura skraca okno', async ({ app, page }) => {
    await app.open()
    await app.tab('Analiza')
    const field = page.getByPlaceholder('Szukaj narzędzia')
    await field.tap()
    await page.setViewportSize({ width: 1280, height: 380 })
    await page.waitForTimeout(400)
    await expect(field).toBeFocused()
    await page.keyboard.type('bufor')
    await expect(field).toHaveValue('bufor')
    await expect(page.locator('.app.phone')).toHaveCount(0)
    await page.setViewportSize({ width: 1280, height: 752 })
    await expect(field).toBeFocused()
  })

  test('pionowo: mapa na całą szerokość, panele od dołu, po obrocie trzy kolumny', async ({ app, page }) => {
    await page.setViewportSize({ width: 800, height: 1180 })
    await app.open({ crs: 'EPSG:2180' }, App.view(500000, 500000, 20))
    const width = async () => (await page.locator('.map').boundingBox())!.width
    expect(await width()).toBeGreaterThan(780)
    await page.getByRole('navigation', { name: 'Główna nawigacja' }).getByRole('button', { name: 'Warstwy' }).tap()
    await expect(page.locator('.sheet[aria-label="Warstwy mapy"]')).toBeVisible()
    await page.getByRole('navigation', { name: 'Główna nawigacja' }).getByRole('button', { name: 'Więcej' }).tap()
    await page.waitForTimeout(500)
    if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/tablet-pion.png` })
    await page.setViewportSize({ width: 1280, height: 752 })
    await expect(page.getByRole('tablist', { name: 'Wstążka' })).toBeVisible()
    await expect(page.locator('.app.phone')).toHaveCount(0)
    // Pasek współrzędnych i przycisk tabeli nie nachodzą na siebie.
    await page.locator('.tabledock button').first().tap()
    const [bar, table] = await Promise.all([page.locator('.coordbar').boundingBox(), page.getByRole('button', { name: 'Pokaż tabelę' }).boundingBox()])
    expect(table!.y + table!.height <= bar!.y || table!.x >= bar!.x + bar!.width).toBe(true)
  })
})
