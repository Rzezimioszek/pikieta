// Moduł „Polska” wyłączony: program działa bez nawiązań do Polski i nie pyta polskich serwerów.
import type { Page } from '@playwright/test'
import { expect, test } from './app'

const off = (page: Page) => page.addInitScript(() => localStorage.getItem('pikieta.pl') ?? localStorage.setItem('pikieta.pl', '0'))
const POLISH_HOSTS = /gugik|geoportal\.gov|gov\.pl|uldk|\.pl\//i

test('bez modułu polskiego: karty, katalog, układ i brak zapytań do polskich serwerów', async ({ app, page }) => {
  await off(page)
  const asked: string[] = []
  page.on('request', (r) => /^https?:/.test(r.url()) && !r.url().includes('localhost') && asked.push(r.url()))
  // Bez ustawień z testów: tak jak przy pierwszym uruchomieniu.
  await page.goto('/')
  await app.ready()
  await app.tab('Usługi sieciowe')
  await expect(page.getByRole('button', { name: 'EZiUDP' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Pobierz dane' })).toHaveCount(0)
  await expect(page.locator('#ribbon-panel')).not.toContainText(/GUGiK|Geoportal/)
  await app.tab('Mapa')
  await expect(page.locator('#ribbon-panel').getByRole('combobox').first()).not.toContainText('PL-2000')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Z katalogu' }).click()
  await expect(page.getByRole('tab', { name: 'Usługa z adresu' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Wykaz GUGiK' })).toHaveCount(0)
  await expect(page.getByRole('dialog')).not.toContainText(/KIEG|GUGiK|BDOT/)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(800)
  expect(asked.filter((u) => POLISH_HOSTS.test(u))).toEqual([])
  expect(asked.some((u) => u.includes('tile.openstreetmap.org')), 'podkład ze świata').toBe(true)
})

test.describe('wyszukiwarka światowa', () => {
  test.use({
    answers: {
      'nominatim.openstreetmap.org': JSON.stringify([
        { display_name: 'München, Bayern, Deutschland', name: 'München', lat: '48.1371', lon: '11.5753', boundingbox: ['48.06', '48.25', '11.36', '11.72'] },
      ]),
    },
  })
  test('miejsce trafia na mapę i do punktów w układzie projektu', async ({ app, page }) => {
    await off(page)
    await app.open({ crs: 'EPSG:25832' })
    const box = page.getByPlaceholder('Miejsce albo adres')
    await box.fill('München')
    await box.press('Enter')
    await expect(page.locator('.hits')).toContainText('München, Bayern')
    await page.getByRole('button', { name: 'Dodaj punkt: München' }).click()
    const [p] = (await app.project()).points
    // cs2cs: 11.5753 48.1371 z EPSG:4326 do EPSG:25832.
    expect(p.y).toBeCloseTo(691589.271, 1)
    expect(p.x).toBeCloseTo(5334746.191, 1)
  })
})
