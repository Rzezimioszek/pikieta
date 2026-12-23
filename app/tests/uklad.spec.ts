// Układ okna na komputerze: wstążka z prawej, tabela i właściwości pod warstwami, narzędzia jako bąbelki.
import { App, expect, test } from './app'

const VIEW = App.view(637240, 486760, 1, 2180)
const own = { wideTable: false, side: 'layers' }
const bubble = (app: App, name: string | RegExp) => app.page.locator('.bubbles').getByRole('button', { name, exact: true }).and(app.page.locator('.bubble'))
async function tool(app: App, name: string) {
  await app.tab('Analiza')
  await app.page.locator('#ribbon-panel').getByRole('button', { name, exact: true }).click()
}

test('wstążka jest z prawej, panel z lewej, mapa sięga góry okna', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', ui: own }, VIEW)
  const [ribbon, map, side] = await Promise.all(['.ribbon', '.mapcard', '.sidebar'].map(async (s) => (await page.locator(s).boundingBox())!))
  expect(side.x + side.width).toBeLessThanOrEqual(map.x)
  expect(map.x + map.width).toBeLessThanOrEqual(ribbon.x)
  expect(map.y).toBeLessThan(12)
  expect(ribbon.height).toBeGreaterThan(800)
  // Zwinięta zostawia ikony, a mapa się poszerza.
  await page.getByRole('button', { name: 'Zwiń wstążkę' }).click()
  await expect.poll(async () => (await page.locator('.ribbon').boundingBox())!.width).toBeLessThan(70)
  await expect.poll(async () => (await page.locator('.mapcard').boundingBox())!.width).toBeGreaterThan(map.width + 100)
  await page.getByRole('tab', { name: 'Mapa', exact: true }).click()
  await expect(page.locator('#ribbon-panel').getByRole('button', { name: 'Widok 3D' })).toBeVisible()
  // Nic nie wystaje w poziomie.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})

test('atrybuty i tabela pod warstwami', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', ui: own }, VIEW)
  await app.loadLayer('grunty.fgb')
  await expect(page.locator('.lower strong.title')).toHaveText('grunty.fgb')
  const lower = page.locator('.lower')
  await lower.getByRole('tab', { name: 'Tabela' }).click()
  await expect(lower.locator('.tframe tbody tr:not(.spacer)').first()).toBeVisible()
  // Kliknięcie obiektu na mapie pokazuje jego atrybuty w tym samym miejscu.
  const b = (await page.locator('.map').boundingBox())!
  await page.waitForTimeout(500)
  await page.mouse.click(b.x + b.width / 2 + 7, b.y + b.height / 2 + 9)
  await expect(lower.locator('.props')).toContainText('obreb')
  // Panel się poszerza, a tabela wychodzi pod mapę i wraca krzyżykiem.
  const g = (await page.locator('.grip.v').boundingBox())!
  await page.mouse.move(g.x + 4, g.y + 100)
  await page.mouse.down()
  await page.mouse.move(g.x + 164, g.y + 100)
  await page.mouse.up()
  expect((await page.locator('.sidebar').boundingBox())!.width).toBeGreaterThan(470)
  await page.getByRole('button', { name: 'Tabela pod mapą' }).click()
  await expect(page.locator('.workspace .tframe')).toBeVisible()
  await page.getByRole('button', { name: 'Zamknij tabelę' }).click()
  await expect(lower.locator('.tframe')).toBeVisible()
  await app.reload()
  await expect(lower.locator('.tframe')).toBeVisible()
  expect((await page.locator('.sidebar').boundingBox())!.width).toBeGreaterThan(470)
})

test('narzędzia jako bąbelki: zwijanie, krzyżyk, kosz', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', ui: { ...own, view: 'map' } }, VIEW)
  await page.keyboard.press('Control+k')
  await page.getByRole('dialog').getByRole('button', { name: /Azymut/ }).first().click()
  await expect(page.locator('.bubbles .item')).toHaveCount(1)
  await tool(app, 'Bufor')
  await tool(app, 'SQL')
  await expect(page.locator('.bubbles .item')).toHaveCount(3)
  await expect(page.locator('.analysis h3')).toHaveText('Zapytanie SQL')
  // Bąbelek przełącza okna, a drugie kliknięcie zwija.
  await bubble(app, 'Bufor').click()
  await expect(page.locator('.analysis h3')).toHaveText('Bufor')
  await bubble(app, 'Bufor').click()
  await expect(page.locator('.window')).toHaveCount(0)
  await expect(page.locator('.bubbles .item')).toHaveCount(3)
  // Przejście do innego narzędzia w tym samym oknie zmienia bąbelek, a nie dokłada nowego.
  await bubble(app, 'Bufor').click()
  await page.locator('.analysis').getByRole('button', { name: 'Wszystkie' }).click()
  await expect(page.locator('.bubbles .item')).toHaveCount(3)
  await expect(bubble(app, 'Narzędzia analizy')).toBeVisible()
  // Krzyżyk.
  await bubble(app, 'Zapytanie SQL').hover()
  await page.getByRole('button', { name: 'Zamknij: Zapytanie SQL' }).click()
  await expect(page.locator('.bubbles .item')).toHaveCount(2)
  // Upuszczenie obok kosza niczego nie zamyka, na kosz zamyka.
  const drop = async (toBin: boolean) => {
    const a = (await bubble(app, 'Narzędzia analizy').boundingBox())!
    await page.mouse.move(a.x + 24, a.y + 24)
    await page.mouse.down()
    await page.mouse.move(a.x - 40, a.y + 60, { steps: 4 })
    const bin = (await page.locator('.bin').boundingBox())!
    if (toBin) await page.mouse.move(bin.x + bin.width / 2, bin.y + bin.height / 2, { steps: 6 })
    await page.mouse.up()
  }
  await drop(false)
  await expect(page.locator('.bubbles .item')).toHaveCount(2)
  await drop(true)
  await expect(page.locator('.bubbles .item')).toHaveCount(1)
  await expect(page.locator('.bin')).toHaveCount(0)
  // Zamknięte obliczenie zostaje w historii i wraca z niej.
  await page.locator('.bubbles .bubble').press('Delete')
  await expect(page.locator('.bubbles')).toHaveCount(0)
  await page.getByRole('tab', { name: 'Historia', exact: true }).click()
  await page.locator('.upper nav button.open').first().click()
  await expect(page.locator('.bubbles .item')).toHaveCount(1)
  await expect(page.locator('.window')).toBeVisible()
  await app.reload()
  await expect(page.locator('.bubbles .item')).toHaveCount(1)
})
