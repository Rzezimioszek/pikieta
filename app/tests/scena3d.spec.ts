// Nowe warstwy i widok 3D: rysowanie z wysokościami, bryły, rzut warstw na teren i na warstwę 3D.
import { App, expect, file, test } from './app'
import { heightAt, hitTerrain, newGrid, rasterize, follow, type P3 } from '../src/lib/scene/terrain'
import { sunAt, sunDirection } from '../src/lib/scene/sun'
import { project, unproject } from '../src/lib/tmerc'
import { block, triangulate } from '../src/lib/scene/solid'

const PL92 = { lon: 19, scale: 0.9993, east: 500000, north: -5300000 }
const [E, N] = [637240, 486760]
const VIEW = App.view(E, N, 0.5, 2180)
test.slow()

const scene = (app: App) => app.page.locator('.scene')
async function open3d(app: App) {
  await app.tab('Mapa')
  await app.page.locator('#ribbon-panel').getByRole('button', { name: 'Widok 3D', exact: true }).click()
  await built(app)
  await app.settled()
}
/** Czeka, aż scena przestanie się budować. */
async function built(app: App) {
  await expect(scene(app)).toHaveAttribute('data-built', /[1-9]/, { timeout: 40_000 })
  await app.page.waitForTimeout(400)
  await expect(scene(app)).toHaveAttribute('data-built', /[1-9]/, { timeout: 40_000 })
}
async function middle(app: App): Promise<[number, number]> {
  const b = (await app.page.locator('.scene canvas').boundingBox())!
  return [b.x + b.width / 2, b.y + b.height / 2]
}
async function loadRaster(app: App, name: string) {
  const panel = await app.layers()
  await app.pick(() => panel.getByRole('button', { name: 'Dodaj plik' }).click(), name)
  await expect(app.page.locator('strong.title')).toHaveText(name)
}
async function newLayer(app: App, o: { name: string; geometry: string; z?: boolean; format?: string }) {
  const panel = await app.layers()
  await panel.getByRole('button', { name: 'Utwórz plik' }).click()
  const d = app.page.getByRole('dialog')
  await d.getByRole('textbox', { name: 'Nazwa', exact: true }).fill(o.name)
  await d.getByLabel('Geometria').selectOption({ label: o.geometry })
  if (o.format) await d.getByLabel('Format zapisu').selectOption(o.format)
  if (o.z) await d.getByLabel(/Z wysokościami/).check()
  await d.getByRole('button', { name: 'Utwórz i rysuj' }).click()
  await expect(app.page.locator('strong.title')).toHaveText(o.name)
  await expect(app.page.getByRole('toolbar', { name: 'Rysowanie obiektu' })).toBeVisible()
}

test('siatka terenu: wysokość, promień, trójkąty', () => {
  const g = newGrid([0, 0, 100, 50], 101)
  expect([g.cols, g.rows]).toEqual([101, 51])
  // Płaszczyzna z dwóch trójkątów.
  const h = (x: number, y: number) => 10 + 0.1 * x + 0.2 * y
  const c = (x: number, y: number): P3 => [x, y, h(x, y)]
  rasterize(g, triangulate([[c(0, 0), c(100, 0), c(100, 50), c(0, 50), c(0, 0)]]))
  expect(heightAt(g, 33.3, 17.7)).toBeCloseTo(h(33.3, 17.7), 4)
  expect(heightAt(g, -1, 5)).toBeNaN()
  const at = hitTerrain(g, [50, -100, 120], [0, 1, -0.8])!
  expect(at[2]).toBeCloseTo(h(at[0], at[1]), 3)
  expect(at[2]).toBeCloseTo(120 - 0.8 * (at[1] + 100), 3)
  expect(hitTerrain(g, [50, 25, 500], [0, 0, -1])![2]).toBeCloseTo(h(50, 25), 3)
  expect(hitTerrain(g, [50, 25, 500], [0, 0, 1])).toBeNull()
  for (const p of follow(g, [[10, 10], [90, 40]])) expect(p[2]).toBeCloseTo(h(p[0], p[1]), 3)
  // Bryła z otworem: 2 podstawy i 8 ścian, pole ścian pionowych się nie gubi.
  const ring = (a: number, b: number): P3[] => [[a, a, NaN], [b, a, NaN], [b, b, NaN], [a, b, NaN], [a, a, NaN]]
  const s = block([ring(0, 10), ring(2, 4)], 100, 105)
  expect(s.length).toBe(10)
  const area = s.reduce((sum, f) => {
    const t = f.t === 'polygon' ? triangulate(f.rings) : []
    for (let i = 0; i < t.length; i += 9) {
      const [u, v] = [[3, 4, 5], [6, 7, 8]].map((k) => k.map((j, m) => t[i + j] - t[i + m]))
      sum += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
    }
    return sum
  }, 0)
  expect(area).toBeCloseTo(2 * 96 + 5 * (40 + 8), 6)
})

test('nowa warstwa: rysowanie, atrybuty, cofanie, zapis i powrót po przeładowaniu', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await newLayer(app, { name: 'Ogrodzenia', geometry: 'linie', format: 'geojson' })
  const click = async (e: number, n: number, twice = false) => {
    const [x, y] = await app.at([E, N], [e, n], 0.5)
    await (twice ? page.mouse.dblclick(x, y) : page.mouse.click(x, y))
    await page.waitForTimeout(300)
  }
  await click(E, N)
  await click(E + 20, N, true)
  await expect.poll(async () => (await app.classes()).Ogrodzenia).toBe(1)
  // Rysowanie trwa dalej bez klikania przycisku.
  await click(E, N + 20)
  await click(E + 30, N + 20, true)
  await expect.poll(async () => (await app.classes()).Ogrodzenia).toBe(2)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await app.classes()).Ogrodzenia).toBe(1)
  await page.keyboard.press('Control+y')
  await expect.poll(async () => (await app.classes()).Ogrodzenia).toBe(2)
  await app.reload()
  await app.openLayer('Ogrodzenia')
  expect(await app.classes()).toEqual({ Ogrodzenia: 2 })
  const f = await app.save(() => page.getByRole('button', { name: 'Zapisz GEOJSON' }).click())
  expect(f.name).toBe('Ogrodzenia.geojson')
  const g = JSON.parse(f.bytes.toString())
  expect(g.features.length).toBe(2)
  expect(g.features[0].geometry.type).toBe('LineString')
  expect('nazwa' in g.features[0].properties).toBe(true)
})

test('rysowanie 2D z wysokością z rastra', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await loadRaster(app, 'teren.tif')
  await newLayer(app, { name: 'Pikiety', geometry: 'punkty', z: true, format: 'csv' })
  const [x, y] = await app.at([E, N], [E, N], 0.5)
  await page.mouse.click(x, y)
  await expect.poll(async () => (await app.classes()).Pikiety).toBe(1)
  await page.keyboard.press('Escape')
  const f = await app.save(() => page.getByRole('button', { name: 'Zapisz CSV' }).click())
  expect(f.bytes.toString()).toMatch(/POINT Z ?\([\d.]+ [\d.]+ \d+\.\d+\)/)
})

test('widok 3D: teren, bryła, zaznaczanie i rysowanie na dachu', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await loadRaster(app, 'teren.tif')
  await app.loadLayer('grunty.fgb')
  await app.classes()
  await app.loadLayer('budynek.gml')
  await expect(page.locator('strong.title')).toHaveText('budynek.gml')
  expect(await app.classes()).toEqual({ Building: 1 })
  // Wczytanie przybliża mapę do budynku, więc jest na środku sceny.
  await page.waitForTimeout(800)
  await open3d(app)
  await expect(scene(app)).toHaveAttribute('data-objects', '1')
  await page.getByRole('button', { name: 'Z góry' }).click()
  await app.settled()
  const [x, y] = await middle(app)
  await page.mouse.click(x, y)
  await expect(page.getByLabel('rodzaj', { exact: true })).toHaveValue('mieszkalny')
  await page.screenshot({ path: test.info().outputPath('scena.png') })

  // Punkt narysowany w 3D ma wysokość ściany (podłoga bryły: 100 m), a nie terenu.
  await page.getByRole('button', { name: 'Mapa 2D' }).click()
  await newLayer(app, { name: 'Reper', geometry: 'punkty', z: true, format: 'csv' })
  await open3d(app)
  await page.getByRole('button', { name: 'Z góry' }).click()
  await app.settled()
  await page.waitForTimeout(300)
  await page.mouse.move(...(await middle(app)))
  await expect(page.locator('.scene .pill')).toContainText('H ')
  const ground = Number(/H ([\d.]+)/.exec((await page.locator('.scene .pill').textContent())!)![1])
  await page.mouse.click(...(await middle(app)))
  // Programowa karta graficzna przy obciążeniu rysuje scenę kilka sekund.
  await expect.poll(async () => (await app.classes()).Reper, { timeout: 20_000 }).toBe(1)
  await page.keyboard.press('Escape')
  const f = await app.save(() => page.getByRole('button', { name: 'Zapisz CSV' }).click())
  const h = Number(/POINT Z ?\([\d.]+ [\d.]+ ([\d.]+)\)/.exec(f.bytes.toString())![1])
  expect(Math.abs(h - Math.max(100, ground))).toBeLessThan(0.05)
})

test('rzut warstwy na warstwę 3D: TIN jako teren i wysokości w danych', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await loadRaster(app, 'teren.tif')
  await app.loadLayer('grunty.fgb')
  await app.classes()
  const t = page.locator('.analysis')
  const tool = async (name: string) => {
    await app.tab('Analiza')
    await page.locator('#ribbon-panel').getByRole('button', { name: 'Wszystkie', exact: true }).click()
    await page.getByLabel('Szukaj narzędzia').fill(name)
    await t.locator('button.item').first().click()
    await expect(t.locator('h3').first()).toHaveText(name)
  }
  const run = async (text: string) => {
    await t.getByRole('button', { name: 'Wykonaj' }).click()
    await expect(t.getByRole('status')).toContainText(text, { timeout: 20_000 })
  }
  await tool('Centroidy')
  await run('grunty_centroidy')
  await tool('Wysokości wierzchołków')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty_centroidy' })
  await t.getByRole('group', { name: 'Rastry' }).getByRole('checkbox', { name: 'teren.tif' }).check()
  await run('grunty_centroidy_wysokosci')
  await tool('Siatka trójkątów (TIN)')
  await t.getByRole('combobox', { name: 'Warstwa punktów', exact: true }).selectOption({ label: 'grunty_centroidy_wysokosci' })
  await run('wysokosci_tin')
  // Działki rzutowane na TIN: każdy wierzchołek w zasięgu dostaje wysokość powierzchni.
  await tool('Wysokości wierzchołków')
  await t.getByRole('combobox', { name: 'Warstwa', exact: true }).selectOption({ label: 'grunty.fgb' })
  await t.getByRole('combobox', { name: 'Wysokość z', exact: true }).selectOption('warstwa')
  await t.getByRole('combobox', { name: 'Warstwa z powierzchnią', exact: true }).selectOption({ label: 'grunty_centroidy_wysokosci_tin' })
  await run('grunty_wysokosci')
  // Okno narzędzia leży nad sceną: zwinięte zostawia bąbelek.
  await page.getByRole('button', { name: 'Zwiń do bąbelka' }).click()

  await open3d(app)
  const s = page.getByRole('region', { name: 'Ustawienia widoku 3D' })
  await s.getByRole('combobox', { name: 'Teren', exact: true }).selectOption({ label: 'grunty_centroidy_wysokosci_tin' })
  await s.getByLabel('Sposób pokazania: grunty.fgb').selectOption({ label: 'bryły z obrysów' })
  await s.getByRole('combobox', { name: 'Wysokość z pola', exact: true }).selectOption('cena')
  await built(app)
  await page.getByRole('button', { name: 'Pomiar' }).click()
  const [x, y] = await middle(app)
  await page.mouse.click(x - 60, y)
  await page.mouse.click(x + 60, y)
  await expect(page.locator('.status')).toContainText('w przestrzeni')
  await page.screenshot({ path: test.info().outputPath('tin.png') })
  const f = await app.save(() => page.getByRole('button', { name: 'GLB' }).click())
  expect(f.bytes.subarray(0, 4).toString()).toBe('glTF')
  expect(f.bytes.length).toBeGreaterThan(50_000)
})

test('widok 3D: chmura punktów i brak wysokości', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await app.loadLayer('grunty.fgb')
  await app.classes()
  await open3d(app)
  await expect(page.getByText('teren jest płaszczyzną')).toBeVisible()
  await page.getByRole('button', { name: 'Mapa 2D' }).click()
  await loadRaster(app, 'chmura.las')
  await page.getByRole('button', { name: 'Pokaż', exact: true }).first().click()
  await page.waitForTimeout(800)
  await open3d(app)
  await expect(scene(app)).toHaveAttribute('data-objects', /^[1-9]\d{2,}$/)
  void file
})

test('GESUT: przewody i studnie z wysokościami z rzędnych, przezroczysty teren', async ({ app, page }) => {
  await app.open({}, App.view(7501200, 5789200, 0.1))
  await app.loadLayer('gesut.gml')
  await page.getByPlaceholder(/Działka, adres/).fill(App.view(7501200, 5789200, 0.1))
  await page.getByPlaceholder(/Działka, adres/).press('Enter')
  await page.waitForTimeout(500)
  await open3d(app)
  await expect(page.getByLabel('Sposób pokazania: gesut.gml')).toContainText('automatycznie (wysokości z danych)')
  await page.getByLabel(/Krycie terenu/).fill('0.4')
  await expect(page.getByText('Krycie terenu: 40%')).toBeVisible()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Ustawienia' }).click()
  await page.screenshot({ path: test.info().outputPath('gesut.png') })
  // Przewód bez rzędnych zostaje na mapie leżącej na terenie i daje się wskazać.
  await page.getByRole('button', { name: /Z góry/ }).click()
  await page.waitForTimeout(500)
  const [x, y] = await middle(app)
  await page.mouse.click(x, y - 60)
  await expect(page.locator('.props')).toContainText('GES_PrzewodWodociagowy')
})

test('położenie słońca: wschód, zachód i górowanie w Warszawie, północ mapy', () => {
  const [lat, lon] = [52.23, 21.01]
  // Wschód i zachód (brzeg tarczy z refrakcją: środek 0,833° pod horyzontem) według tablic, czas UTC.
  for (const t of ['2026-06-21T02:14Z', '2026-06-21T19:01Z', '2026-12-21T06:43Z', '2026-12-21T14:25Z']) expect(Math.abs(sunAt(new Date(t), lat, lon).altitude + 0.833), t).toBeLessThan(0.25)
  const noon = sunAt(new Date('2026-06-21T10:37:45Z'), lat, lon)
  expect(noon.altitude).toBeCloseTo(90 - lat + 23.44, 1)
  expect(noon.azimuth).toBeCloseTo(180, 0)
  expect(sunAt(new Date('2026-06-21T06:00Z'), lat, lon).azimuth).toBeLessThan(110)
  // W PL-1992 w Warszawie północ mapy odchylona jest o ok. 1,6°: w południe słoneczne kierunek nie jest osią mapy.
  const d = sunDirection(new Date('2026-06-21T10:37:45Z'), [E, N], { to: (c) => unproject(c, PL92), from: (c) => project(c, PL92) }).dir
  expect((Math.atan2(d[0], d[1]) * 180) / Math.PI).toBeCloseTo(180 - 1.58, 0)
  expect(Math.hypot(...d)).toBeCloseTo(1, 9)
})

test('cień budynku: pada na północ i znika po wyłączeniu słońca', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  // Budynek 20 × 14 m i niższa przybudówka od wschodu.
  const box = (e: number, n: number, w: number, h: number, height: number) => ({ type: 'Feature', properties: { wysokosc: height }, geometry: { type: 'Polygon', coordinates: [[[e, n], [e + w, n], [e + w, n + h], [e, n + h], [e, n]]] } })
  const doc = { type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2180' } }, features: [box(E - 10, N - 14, 20, 14, 12), box(E + 10, N - 10, 8, 8, 4)] }
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'budynki.geojson', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) })
  await expect(page.locator('strong.title')).toHaveText('budynki.geojson')
  await page.waitForTimeout(800)
  await page.locator('.ol-zoom-out').click()
  await page.waitForTimeout(600)
  await open3d(app)
  await page.getByLabel('Sposób pokazania: budynki.geojson').selectOption('block')
  await page.getByLabel('Wysokość z pola').selectOption('wysokosc')
  await built(app)
  await page.getByRole('button', { name: 'Z góry' }).click()
  await app.settled()
  /** Jasność scen w słupku pikseli nad i pod środkiem. */
  const light = async () => {
    const [x, y] = await middle(app)
    const shot = await page.screenshot({ clip: { x: x - 2, y: y - 160, width: 4, height: 320 } })
    return page.evaluate(async (d) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${d}`)).blob())
      const c = new OffscreenCanvas(img.width, img.height).getContext('2d')!
      c.drawImage(img, 0, 0)
      const px = c.getImageData(0, 0, img.width, img.height).data
      const row = (y: number) => px[y * img.width * 4] + px[y * img.width * 4 + 1] + px[y * img.width * 4 + 2]
      return Array.from({ length: img.height }, (_, y) => row(y))
    }, shot.toString('base64'))
  }
  const plain = await light()
  await page.getByLabel('Słońce i cienie').check()
  await page.getByLabel('Data', { exact: true }).fill('2026-03-20')
  await page.getByLabel(/^Godzina/).fill('700')
  await expect(page.locator('.sun .hint').first()).toContainText('nad horyzontem')
  await page.waitForTimeout(400)
  const sunny = await light()
  if (process.env.ZRZUT) {
    await page.screenshot({ path: `${process.env.ZRZUT}/cien-gora.png` })
    await page.getByRole('button', { name: 'Z boku' }).click()
    await page.getByLabel(/^Godzina/).fill('960')
    await app.settled()
    await page.screenshot({ path: `${process.env.ZRZUT}/cien-bok.png` })
    await page.getByLabel(/^Godzina/).fill('700')
    await page.getByRole('button', { name: 'Z góry' }).click()
    await app.settled()
  }
  // Teren jest jednobarwny: ciemne piksele to cień. Leży nad środkiem (północ), a pod nim go nie ma.
  const ground = sunny[319]
  const dark = (a: number[]) => a.filter((v) => v < ground * 0.8).length
  expect(dark(sunny.slice(0, 160))).toBeGreaterThan(20)
  expect(dark(sunny.slice(200))).toBe(0)
  await page.getByLabel(/^Godzina/).fill('60')
  await expect(page.locator('.sun .hint').first()).toHaveText('Słońce jest pod horyzontem.')
  await page.getByLabel('Słońce i cienie').uncheck()
  await page.waitForTimeout(300)
  expect(await light()).toEqual(plain)
})

test('wejście i powrót: pierwsza klatka 3D to mapa 2D, a powrót trafia w oglądane miejsce', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await loadRaster(app, 'teren.tif')
  await app.loadLayer('grunty.fgb')
  await app.classes()
  await page.getByPlaceholder(/Działka, adres/).fill(App.view(E, N, 0.5, 2180))
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1200)
  // Mapa 2D i pierwsza klatka sceny, odczytane w chwili zamiany.
  await page.evaluate(() => {
    const w = window as unknown as { first: ImageData }
    const seen = new MutationObserver(() => {
      const s = document.querySelector('.scene')
      if (!s || s.classList.contains('waiting') || w.first) return
      const c = s.querySelector('canvas')!
      const g = new OffscreenCanvas(c.width, c.height).getContext('2d')!
      g.drawImage(c, 0, 0)
      w.first = g.getImageData(0, 0, c.width, c.height)
    })
    seen.observe(document.querySelector('.mapcard')!, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
  })
  const box = (await page.locator('.map').boundingBox())!
  const at = [[0.4, 0.3], [0.5, 0.5], [0.62, 0.7], [0.75, 0.4], [0.55, 0.85]]
  const flat = await page.evaluate(async (d) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${d}`)).blob())
    const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!
    g.drawImage(img, 0, 0)
    ;(window as unknown as { flat: ImageData }).flat = g.getImageData(0, 0, img.width, img.height)
    return [img.width, img.height]
  }, (await page.screenshot({ clip: box })).toString('base64'))
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Widok 3D', exact: true }).click()
  await built(app)
  const pairs = await page.evaluate(
    ([at, flat]) => {
      const w = window as unknown as { first: ImageData; flat: ImageData }
      // Średnia z kwadratu 5 × 5: krawędzie wygładzają się w obu widokach trochę inaczej.
      const px = (d: ImageData, fx: number, fy: number) => {
        const sum = [0, 0, 0]
        for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (let k = 0; k < 3; k++) sum[k] += d.data[(Math.round(fy * d.height + j) * d.width + Math.round(fx * d.width + i)) * 4 + k]
        return sum.map((v) => v / 25)
      }
      return at.map(([x, y]) => [px(w.flat, x, y), px(w.first, x, y)]).concat([[flat, [w.first.width, w.first.height]]])
    },
    [at, flat] as const,
  )
  for (const [a, b] of pairs.slice(0, -1)) for (let k = 0; k < 3; k++) expect(Math.abs(a[k] - b[k]), JSON.stringify(pairs)).toBeLessThan(12)
  await app.settled()

  // Przesunięcie w 3D i powrót: mapa 2D pokazuje to, na co patrzyła kamera.
  const [x, y] = await middle(app)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 200, y, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(700)
  // Prawy przycisk obraca, a przycisk północy wraca do północy; z kłódką obrót nie działa.
  const north = page.locator('.scene').getByRole('button', { name: /^Północ do góry/ })
  const turned = () => north.evaluate((b) => b.classList.contains('turned'))
  const rotate = async () => {
    await page.mouse.move(x, y)
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(x + 150, y, { steps: 8 })
    await page.mouse.up({ button: 'right' })
    await page.waitForTimeout(700)
  }
  await rotate()
  expect(await turned()).toBe(true)
  await north.click()
  await expect.poll(turned).toBe(false)
  await app.settled()
  await north.click({ button: 'right' })
  await rotate()
  expect(await turned()).toBe(false)
  await north.click({ button: 'right' })
  await page.getByRole('button', { name: 'Mapa 2D' }).click()
  await expect(scene(app)).toHaveCount(0)
  const f = await app.save(() => page.keyboard.press('Control+s'))
  const v = JSON.parse(f.bytes.toString()).map.view
  // Kamera przesunęła się na wschód, a skala została.
  expect(v.center[0]).toBeGreaterThan(E + 60)
  expect(Math.abs(v.center[1] - N)).toBeLessThan(10)
  expect(v.resolution).toBeGreaterThan(0.45)
  expect(v.resolution).toBeLessThan(0.56)
})
