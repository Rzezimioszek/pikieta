// Wersja angielska: żadnych polskich napisów w głównych widokach, komunikaty rdzenia przetłumaczone,
// a przełącznik języka działa w obie strony i nie rusza projektu.
import type { Page } from '@playwright/test'
import { expect, test } from './app'

const POINTS = [
  { id: '1', x: 5788400, y: 7500800, h: 100.5, code: 'a' },
  { id: '2', x: 5788500, y: 7500900, h: null, code: 'b' },
  { id: '3', x: 5788500, y: 7500800, h: null, code: '' },
]
const TASKS = 18
const english = (page: Page) =>
  page.addInitScript(() => sessionStorage.getItem('jezyk') || (sessionStorage.setItem('jezyk', '1'), localStorage.setItem('pikieta.lang', 'en')))

/** Napisy (treść, podpowiedzi, etykiety) wyglądające na polskie. */
async function polish(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    // Wybór języka, przykładowe nazwy miejsc i nazwy własne.
    const own = /^(Język \/ Language|Polski)$|Rynek Główny|GDOŚ|^e-mapa$/
    const word = /[ąćęłńóśźż]|\b(nie|brak|punkt|punkty|punktu|warstw[aey]?|zapisz|wczytaj|pole|jest|oraz|albo|dodaj|plik|nowy|nowa|obiekt|wszystkie|zaznacz\w*|raport|projekt|mapa|widok|od|przy|linia|kierunek|odczyt|bok|tak)\b/i
    const out = new Set<string>()
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const t = n.textContent!.trim()
      if (t && !n.parentElement!.closest('script,style,.data') && word.test(t) && !own.test(t)) out.add(t)
    }
    for (const e of document.querySelectorAll('[title],[aria-label],[placeholder]'))
      for (const a of ['title', 'aria-label', 'placeholder']) {
        const t = e.getAttribute(a)
        if (t && word.test(t) && !own.test(t)) out.add(`${a}: ${t}`)
      }
    return [...out]
  })
}

test('główne widoki po angielsku', async ({ app, page }) => {
  await english(page)
  await app.open({ points: POINTS })
  const left: Record<string, string[]> = {}
  const look = async (where: string) => {
    await page.waitForTimeout(150)
    const p = await polish(page)
    if (p.length) left[where] = p
  }
  await look('start')
  for (const t of ['Project', 'Calculations', 'Map', 'Analysis', 'Web services']) {
    await app.tab(t)
    await look(`karta ${t}`)
  }
  await page.getByRole('button', { name: 'Download data' }).click()
  await look('pobieranie')
  await app.tab('Web services')
  await page.getByRole('button', { name: 'EZiUDP', exact: false }).first().click()
  await look('EZiUDP')
  await app.tab('Web services')
  await page.getByRole('button', { name: /^Debugger/ }).click()
  await look('debuger')
  await app.tab('Map')
  await page.getByRole('button', { name: 'From catalogue' }).first().click()
  await look('katalog')
  await page.getByRole('tab', { name: 'Service from address' }).click()
  await look('usługa z adresu')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  await look('wybór zadania')
  await page.keyboard.press('Escape')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Layers', exact: true }).click()
  await look('warstwy')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Layouts', exact: true }).click()
  await look('wydruki: wzory')
  await page.getByRole('dialog', { name: 'Layouts' }).getByRole('button', { name: /^Map for design/ }).click()
  await page.waitForTimeout(800)
  await look('wydruki: arkusz')
  expect(left).toEqual({})
})

test('narzędzia analizy po angielsku', async ({ app, page }) => {
  // Kilkadziesiąt narzędzi po kolei, każde z animacją okna.
  test.slow()
  await english(page)
  await app.open({ points: POINTS })
  const left: Record<string, string[]> = {}
  await app.tab('Analysis')
  const cats = page.locator('.toollist .cat')
  await expect(cats.first()).toBeVisible()
  for (let i = 0; i < (await cats.count()); i++) await cats.nth(i).click()
  const items = page.locator('.toollist button.item')
  await expect(items.first()).toBeVisible()
  const n = await items.count()
  expect(n).toBeGreaterThan(20)
  for (let i = 0; i <= n; i++) {
    const p = await polish(page)
    if (p.length) left[i ? `narzędzie ${i}` : 'lista'] = p
    if (i) await page.locator('.analysis').getByRole('button', { name: 'All', exact: true }).click()
    if (i < n) await items.nth(i).click()
  }
  expect(left).toEqual({})
})

test('obliczenia po angielsku', async ({ app, page }) => {
  await english(page)
  await app.open({ points: POINTS })
  const left: Record<string, string[]> = {}
  await app.tab('Calculations')
  await page.keyboard.press('Control+k')
  const items = page.getByRole('dialog').locator('button.item b, button.item strong, button.item .title')
  const names = [...new Set(await items.allTextContents())]
  expect(names.length, 'lista zadań').toBeGreaterThanOrEqual(TASKS)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  for (const name of names) {
    await page.keyboard.press('Control+k')
    await page.getByRole('dialog').locator('button.item').filter({ hasText: name }).first().click()
    await page.waitForTimeout(100)
    const p = await polish(page)
    if (p.length) left[name] = p
  }
  expect(left).toEqual({})
})

test('warstwa: uwagi walidacji i błędy rdzenia po angielsku', async ({ app, page }) => {
  await english(page)
  await app.open()
  await app.tab('Project')
  await app.pick(() => page.getByRole('button', { name: 'Load layer', exact: true }).click(), 'egib.gml')
  await expect(page.locator('.classes li').first()).toBeVisible()
  await expect(page.locator('.classes')).toContainText('Parcels')
  expect((await polish(page)).filter((t) => !/^\S+$/.test(t) && !/Opis z/.test(t))).toEqual([])
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Load layer', exact: true }).click()
  await (await chooser).setFiles({ name: 'zly.geojson', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await app.toast(/zly\.geojson/)
  expect(await page.locator('.toast.error').allTextContents()).not.toContainEqual(expect.stringMatching(/[ąćęłńóśźż]/))
})

test('przełącznik języka: tam i z powrotem, projekt bez zmian', async ({ app, page }) => {
  await app.open({ points: POINTS })
  await page.getByLabel('Język / Language').selectOption('en')
  await expect(page.getByRole('tab', { name: 'Project', exact: true })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  expect((await app.project()).points).toEqual(POINTS)
  await page.getByLabel('Język / Language').selectOption('pl')
  await expect(page.getByRole('tab', { name: 'Projekt', exact: true })).toBeVisible()
})
