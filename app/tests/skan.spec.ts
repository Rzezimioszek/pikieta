// Kalibracja skanu. `skan.png`: krzyże siatki PL-2000/7 co 100 m, piksel 0,25 m, skan obrócony o 1,2 g
// w prawo, w środku czerwony kwadrat 100 × 100 m (środek X 5788400, Y 7501000).
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'

const [W, H] = [1600, 1200]
/** Krzyże: X, Y i położenie na skanie. */
const CROSSES = [
  { x: 5788400, y: 7500900, c: 415.01, r: 792.32 },
  { x: 5788500, y: 7500900, c: 407.47, r: 392.39 },
  { x: 5788400, y: 7501100, c: 1214.87, r: 777.24 },
  { x: 5788500, y: 7501100, c: 1207.33, r: 377.31 },
]
const points = [{ id: 'S1', x: 5788500, y: 7501100, h: null, code: '' }]

async function openScan(app: App, name: string) {
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Dodaj plik' }).click(), name)
  await expect(app.page.locator('.window strong.heading')).toHaveText('Kalibracja skanu')
}
/** Klika na podglądzie piksel skanu (podgląd dopasowany do okna z marginesem 12 px). */
async function clickScan(page: Page, c: number, r: number) {
  const v = page.locator('.scan .view')
  await v.scrollIntoViewIfNeeded()
  const b = (await v.locator('.ol-viewport').boundingBox())!
  const res = Math.max(W / (b.width - 24), H / (b.height - 24))
  await page.mouse.click(b.x + b.width / 2 + (c - W / 2) / res, b.y + b.height / 2 + (r - H / 2) / res)
}
async function colorAt(page: Page, dx: number, dy: number) {
  const b = (await page.locator('.map').boundingBox())!
  const shot = await page.screenshot({ clip: { x: Math.round(b.x + b.width / 2 + dx), y: Math.round(b.y + b.height / 2 + dy), width: 1, height: 1 } })
  return page.evaluate(async (src) => {
    const img = new Image()
    img.src = src
    await img.decode()
    const g = document.createElement('canvas').getContext('2d')!
    g.drawImage(img, 0, 0)
    return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, `data:image/png;base64,${shot.toString('base64')}`)
}
const red = (c: number[]) => c[0] > 150 && c[1] < 90 && c[2] < 90

test('skan z krzyżami: punkty wpisane, wskazane na mapie i numerem, wynik w dobrym miejscu', async ({ app, page }) => {
  await app.open({ points }, App.view(7501000, 5788400, 1))
  await openScan(app, 'skan.png')
  await expect(page.locator('.scan .name')).toContainText('1600 × 1200')
  await app.settled()
  const to = page.locator('.scan .to')
  for (const [i, p] of CROSSES.entries()) {
    await clickScan(page, p.c, p.r)
    await expect(to).toHaveCount(i + 1)
    if (i === 0) {
      // Miejsce wskazane na mapie: 100 m na zachód od środka.
      await expect(page.locator('.modebar')).toContainText('miejsce punktu 1')
      const b = (await page.locator('.map').boundingBox())!
      await page.mouse.click(b.x + b.width / 2 - 100, b.y + b.height / 2)
      await expect(to.nth(0)).toHaveValue(/^57884\d\d\.\d{3} 75009\d\d\.\d{3}$/)
      const [x, y] = (await to.nth(0).inputValue()).split(' ').map(Number)
      expect(Math.hypot(x - p.x, y - p.y)).toBeLessThan(1.5)
    }
    await to.nth(i).fill(p.x === points[0].x && p.y === points[0].y ? 'S1' : `${p.x} ${p.y}`)
  }
  const result = page.locator('.scan .result')
  await expect(result).toContainText(/Obrót\s*1,[12]\d\d g/)
  await expect(result).toContainText(/Piksel skanu\s*0,2(49|50)/)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/skan1.png` })
  await page.getByRole('button', { name: 'Kalibruj i dodaj do mapy' }).click()
  await app.toast(/skan_2178\.tif: skan jest na mapie/)
  // Środek czerwonego kwadratu i miejsce poza nim, na białym tle skanu.
  await page.locator('.window').getByRole('button', { name: 'Zwiń do bąbelka' }).click()
  await app.settled()
  // Położenie na ekranie z odczytu współrzędnych kursora, bo mapa przybliżyła się do skanu.
  const b = (await page.locator('.map').boundingBox())!
  const read = async (dx: number, dy: number) => {
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy)
    await page.waitForTimeout(100)
    const t = await page.locator('.pill.cursor').innerText()
    return [Number(/Y ([\d.]+)/.exec(t)![1]), Number(/X ([\d.]+)/.exec(t)![1])]
  }
  await page.waitForTimeout(600)
  const [o, q] = [await read(0, 0), await read(100, 100)]
  const k = (q[0] - o[0]) / 100
  const at = (e: number, n: number) => colorAt(page, (e - o[0]) / k, -(n - o[1]) / k)
  await page.mouse.move(5, 5)
  for (const [e, n] of [[7501000, 5788400], [7500955, 5788400], [7501045, 5788445], [7501000, 5788355]]) await expect.poll(async () => red(await at(e, n)), `${e} ${n}`).toBe(true)
  for (const [e, n] of [[7500945, 5788420], [7501055, 5788380], [7501020, 5788455]]) expect(red(await at(e, n)), `${e} ${n}`).toBe(false)
  await page.screenshot({ path: process.env.ZRZUT ? `${process.env.ZRZUT}/skan2.png` : undefined })
})

test('punkty kalibracji: zapis, wczytanie i pamięć skanu', async ({ app, page }) => {
  await app.open({ points }, App.view(7501000, 5788400, 1))
  await openScan(app, 'skan.png')
  await app.settled()
  const to = page.locator('.scan .to')
  for (const [i, p] of CROSSES.slice(0, 3).entries()) {
    await clickScan(page, p.c, p.r)
    await to.nth(i).fill(`${p.x} ${p.y}`)
  }
  const saved = await app.save(() => page.getByRole('button', { name: 'Zapisz punkty' }).click())
  expect(saved.name).toBe('skan.points')
  const text = saved.bytes.toString()
  expect(text).toContain('#CRS: EPSG:2178\nmapX,mapY,sourceX,sourceY,enable')
  expect(text).toMatch(/\n7500900,5788400,41\d(\.\d+)?,-79\d/)
  const world = await app.save(() => page.getByRole('button', { name: 'Zapisz plik WLD' }).click())
  expect(world.name).toBe('skan.pgw')
  expect(world.bytes.toString().trim().split('\n')).toHaveLength(6)
  // Dwa razy ten sam skan: punkty wracają.
  await app.saved()
  await openScan(app, 'skan.png')
  await app.toast('Przywrócono 3 punktów tego skanu.')
  await expect(to).toHaveCount(3)
  await expect(to.nth(1)).toHaveValue('5788500 7500900')
  // Pomyłka w jednym punkcie jest pokazana, gdy są cztery i więcej; zamienione osie też.
  for (const i of [0, 1, 2]) await to.nth(i).fill(`${CROSSES[i].y} ${CROSSES[i].x}`)
  await expect(page.locator('.scan [role=alert]')).toContainText('lustrzanym odbiciu')
})

test('PDF: strona zamienia się na skan', async ({ app, page }) => {
  await app.open({}, App.view(7501000, 5788400, 1))
  await openScan(app, 'skan.pdf')
  await expect(page.locator('.scan .pdf')).toContainText('Strona 271 × 203 mm')
  await page.getByLabel('Rozdzielczość [DPI]').selectOption('150')
  await page.getByRole('button', { name: 'Otwórz stronę' }).click()
  await expect(page.locator('.scan .name')).toContainText('skan.png 1600 × 1200')
  // Barwa kwadratu ze strony PDF na podglądzie.
  const b = (await page.locator('.scan .view .ol-viewport').boundingBox())!
  const res = Math.max(W / (b.width - 24), H / (b.height - 24))
  const m = (await page.locator('.map').boundingBox())!
  const at = [b.x + b.width / 2 + (840 - W / 2) / res - m.x - m.width / 2, b.y + b.height / 2 + (860 - H / 2) / res - m.y - m.height / 2]
  await expect.poll(async () => red(await colorAt(page, at[0], at[1]))).toBe(true)
})

test('obraz z plikiem JGW od razu jest rastrem', async ({ app, page }) => {
  await app.open({}, App.view(7501000, 5788400, 1))
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Dodaj plik' }).click(), 'arkusz.jpg', 'arkusz.jgw')
  await expect(page.locator('strong.title')).toHaveText('arkusz.jpg')
  // Ten sam rysunek co skan, bez obrotu: kwadrat jest kilka metrów obok.
  await expect.poll(async () => red(await colorAt(page, 10, 15))).toBe(true)
  await expect.poll(async () => (await colorAt(page, 90, 10)).every((v) => v > 230)).toBe(true)
})
