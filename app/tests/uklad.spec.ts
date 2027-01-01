// Układ okna na komputerze: wstążka z prawej, tabela pod mapą, właściwości pod warstwami, narzędzia jako bąbelki.
import { App, expect, test } from './app'

const VIEW = App.view(637240, 486760, 1, 2180)
const own = { mapShare: 0.5, sideSplit: 0.45, side: 'layers' }
const bubble = (app: App, name: string | RegExp) => app.page.locator('.bubbles').getByRole('button', { name, exact: true }).and(app.page.locator('.bubble'))
const tool = (app: App, name: string) => app.tool(name)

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

test('prawy panel: szerokość przeciąganiem i z klawiatury, ta sama dla poleceń i narzędzia', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', ui: own }, VIEW)
  const width = async () => Math.round((await page.locator('.ribbon').boundingBox())!.width)
  const map = async () => (await page.locator('.mapcard').boundingBox())!.width
  const grip = page.getByRole('separator', { name: 'Szerokość prawego panelu' })
  const drag = async (dx: number) => {
    const g = (await grip.boundingBox())!
    await page.mouse.move(g.x + 4, g.y + 200)
    await page.mouse.down()
    await page.mouse.move(g.x + 4 + dx, g.y + 200, { steps: 4 })
    await page.mouse.up()
  }
  expect(await width()).toBe(320)
  const before = await map()
  await drag(-150)
  await expect.poll(width).toBeGreaterThan(460)
  expect(await map()).toBeLessThan(before - 140)
  const list = await width()
  // Otwarcie narzędzia nie zmienia szerokości, a zmiana przy narzędziu zostaje dla listy.
  await tool(app, 'Bufor')
  await expect(page.locator('.ribbon.docked')).toBeVisible()
  await page.waitForTimeout(400)
  expect(await width()).toBe(list)
  await grip.focus()
  await page.keyboard.press('ArrowLeft')
  await expect.poll(width).toBe(list + 24)
  await app.tab('Mapa')
  await expect.poll(width).toBe(list + 24)
  await app.reload()
  await app.tab('Mapa')
  await expect.poll(width).toBe(list + 24)
  // Dwuklik przywraca domyślną, a zwinięty panel nie ma uchwytu.
  await grip.dblclick()
  await expect.poll(width).toBe(320)
  await page.getByRole('button', { name: 'Zwiń wstążkę' }).click()
  await expect(grip).toHaveCount(0)
})

for (const [ribbonWidth, toolWidth, now] of [[300, 360, 300], [248, 420, 420], [248, 360, 320]])
  test(`prawy panel: starsze szerokości ${ribbonWidth} i ${toolWidth} dają ${now}`, async ({ app, page }) => {
    await app.open({ crs: 'EPSG:2180', ui: { ...own, ribbonWidth, toolWidth } }, VIEW)
    await expect.poll(async () => Math.round((await page.locator('.ribbon').boundingBox())!.width)).toBe(now)
  })

test('tabela pod mapą: pół na pół, ukryta, zamiast mapy; atrybuty pod warstwami', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', ui: own }, VIEW)
  await app.loadLayer('grunty.fgb')
  const [lower, dock, map] = [page.locator('.lower'), page.locator('.workspace .tabledock'), page.locator('.mapcard')]
  await expect(lower.locator('strong.title')).toHaveText('grunty.fgb')
  const height = async (l: typeof map) => (await l.boundingBox())?.height ?? 0
  await expect(dock.locator('.tframe tbody tr:not(.spacer)').first()).toBeVisible()
  await expect.poll(async () => Math.abs((await height(map)) - (await height(dock)))).toBeLessThan(4)
  // Podział panelu bocznego działa tak samo.
  const [up, low] = [await height(page.locator('.upper')), await height(lower)]
  expect(up / (up + low)).toBeCloseTo(0.45, 1)
  const mode = (name: string) => dock.getByRole('button', { name }).click()

  // Kliknięcie obiektu na mapie pokazuje jego atrybuty pod warstwami, a tabela zostaje.
  await page.waitForTimeout(600)
  const b = (await page.locator('.map').boundingBox())!
  await page.mouse.click(b.x + b.width / 2 + 7, b.y + b.height / 2 + 9)
  await app.chooseFirst()
  await expect(lower.locator('.props')).toContainText('obreb')
  await expect(dock).toBeVisible()

  await mode('Sama tabela, mapa ukryta')
  await expect(map).toBeHidden()
  await expect.poll(() => height(dock)).toBeGreaterThan(800)
  // Przybliżenie do obiektu potrzebuje mapy, więc ona wraca.
  await app.layerTab('Warstwa')
  await lower.getByRole('button', { name: 'Pokaż', exact: true }).click()
  await expect(map).toBeVisible()
  await expect(dock).toBeVisible()

  await mode('Ukryj tabelę')
  await expect(dock).toHaveCount(0)
  await expect.poll(() => height(map)).toBeGreaterThan(800)
  await app.reload()
  await expect(dock).toHaveCount(0)
  await page.getByRole('button', { name: 'Pokaż tabelę' }).click()
  await expect(dock).toBeVisible()

  // Granicę da się przeciągnąć, a przycisk przywraca równy podział.
  const g = (await page.locator('.splitter').boundingBox())!
  await page.mouse.move(g.x + g.width / 2, g.y + 4)
  await page.mouse.down()
  await page.mouse.move(g.x + g.width / 2, g.y - 160)
  await page.mouse.up()
  await expect.poll(async () => (await height(dock)) - (await height(map))).toBeGreaterThan(250)
  await mode('Mapa i tabela pół na pół')
  await expect.poll(async () => Math.abs((await height(map)) - (await height(dock)))).toBeLessThan(4)

  // Rysowanie i widok 3D też przywracają mapę.
  await mode('Sama tabela, mapa ukryta')
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Odległość', exact: true }).click()
  await expect(map).toBeVisible()
})

test('narzędzia jako bąbelki: zwijanie, krzyżyk, kosz', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', ui: own }, VIEW)
  await page.keyboard.press('Control+k')
  await page.getByRole('dialog').getByRole('button', { name: /Azymut/ }).first().click()
  await expect(page.locator('.bubbles .item')).toHaveCount(1)
  await tool(app, 'Bufor')
  await tool(app, 'Zapytanie SQL')
  await expect(page.locator('.bubbles .item')).toHaveCount(3)
  await expect(page.locator('.analysis h3')).toHaveText('Zapytanie SQL')
  // Bąbelek przełącza okna, a drugie kliknięcie zwija.
  await bubble(app, 'Bufor').click()
  await expect(page.locator('.analysis h3')).toHaveText('Bufor')
  await bubble(app, 'Bufor').click()
  await expect(page.locator('.tool')).toHaveCount(0)
  await expect(page.locator('.bubbles .item')).toHaveCount(3)
  // Przejście do innego narzędzia w tym samym oknie zmienia bąbelek, a nie dokłada nowego.
  await bubble(app, 'Bufor').click()
  await page.getByRole('button', { name: 'Poszerz: okno nad mapą i tabelą' }).click()
  await page.locator('.analysis').getByRole('button', { name: 'Wszystkie' }).click()
  await expect(page.locator('.bubbles .item')).toHaveCount(3)
  await expect(bubble(app, 'Narzędzia analizy')).toBeVisible()
  // Poszerzone okno przesuwa się za nagłówek, ale nie da się go wyrzucić poza obszar roboczy.
  const at = async () => (await page.locator('.window').boundingBox())!
  await app.settled()
  const w = await at()
  await page.mouse.move(w.x + 60, w.y + 58)
  await page.mouse.down()
  await page.mouse.move(w.x - 140, w.y + 138, { steps: 3 })
  await page.mouse.up()
  expect((await at()).y).toBeCloseTo(w.y + 80, 0)
  await page.mouse.move(w.x - 140, w.y + 138)
  await page.mouse.down()
  await page.mouse.move(5, 5, { steps: 3 })
  await page.mouse.up()
  expect((await at()).x).toBeGreaterThan(300)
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
  await expect(page.locator('.tool')).toBeVisible()
  await app.reload()
  await expect(page.locator('.bubbles .item')).toHaveCount(1)
})

test('długie narzędzie przewija się w swoim oknie, a nie razem ze stroną', async ({ app, page }) => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ st: 'A', set: '', to: `P${i}`, hz: String(i), dist: '100' }))
  const data = { sigmaDir: '10', sigmaDist: '5', ppm: '0', reduce: 'no', loose: [], rows }
  await app.open({
    points: [{ id: 'A', x: 5788400, y: 7500800, h: null, code: '' }, { id: 'P0', x: 5788500, y: 7500800, h: null, code: '' }],
    calcs: [{ type: 'network', data }],
  })
  await expect(page.getByRole('heading', { name: 'Punkty sieci' })).toBeAttached()
  await page.getByRole('button', { name: 'Zapisz w raporcie' }).scrollIntoViewIfNeeded()
  const box = (await page.locator('.tool').boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height)
  expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(0)
})

test('animacje: okno narzędzia pojawia się płynnie, a przy „ogranicz ruch” od razu', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', ui: own }, VIEW)
  const opened = async () => {
    await page.keyboard.press('Control+k')
    await page.getByRole('dialog').getByRole('button', { name: /Azymut/ }).first().click()
    await expect(page.locator('.tool')).toHaveCount(1)
    return page.evaluate(() => document.getAnimations().length)
  }
  expect(await opened()).toBeGreaterThan(0)
  await app.settled()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await app.reload()
  await page.keyboard.press('Control+k')
  await page.getByRole('dialog').getByRole('button', { name: /Azymut/ }).first().click()
  await expect(page.locator('.tool')).toHaveCount(1)
  const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && Number(a.effect?.getTiming().duration) > 1).length)
  expect(running).toBe(0)
})

test('animacje: ustawienie w programie wyłącza ruch albo samo rozmycie tła', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180', ui: own }, VIEW)
  const blur = () => page.locator('.search .box').first().evaluate((el) => getComputedStyle(el).backdropFilter)
  expect(await blur()).toContain('blur')
  await app.tab('Projekt')
  const motion = page.locator('#ribbon-panel').getByLabel('Animacje i efekty')
  await motion.selectOption('lite')
  await expect.poll(blur).toBe('none')
  await motion.selectOption('off')
  // Przejście karty wstążki rozpoczęte przed wyłączeniem animacji kończy się normalnie.
  await app.settled()
  await page.keyboard.press('Control+k')
  await page.getByRole('dialog').getByRole('button', { name: /Azymut/ }).first().click()
  await expect(page.locator('.tool')).toHaveCount(1)
  const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && Number(a.effect?.getTiming().duration) > 1).map((a) => `${a.constructor.name} ${(a as CSSAnimation).animationName ?? ''} ${(a as CSSTransition).transitionProperty ?? ''} ${a.effect?.getTiming().duration} ${((a.effect as KeyframeEffect)?.target as Element)?.className}`))
  expect(running).toEqual([])
  // Ustawienie zostaje po ponownym uruchomieniu.
  await app.reload()
  expect(await page.evaluate(() => document.documentElement.dataset.motion)).toBe('off')
})
