// Redakcja mapy: znaki z biblioteki i z pliku, właściwości z danych, wielkości w metrach, przesuwanie etykiet.
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'

const [E, N] = [637240, 486760]

/** Prostokąt mapy wokół punktu: ile pikseli ma kolor i gdzie jest ich środek (metry od punktu). */
async function blob(app: App, at: [number, number], want: [number, number, number], size = 60) {
  const [x, y] = await app.at([E, N], [E + at[0], N + at[1]], 0.5)
  const shot = await app.page.screenshot({ clip: { x: Math.round(x - size / 2), y: Math.round(y - size / 2), width: size, height: size } })
  return app.page.evaluate(
    async ([src, want, size]) => {
      const img = new Image()
      img.src = src as string
      await img.decode()
      const c = document.createElement('canvas')
      c.width = c.height = size as number
      const g = c.getContext('2d')!
      g.drawImage(img, 0, 0)
      const d = g.getImageData(0, 0, c.width, c.height).data
      let [n, sx, sy] = [0, 0, 0]
      for (let i = 0; i < d.length; i += 4)
        if ((want as number[]).every((v, k) => Math.abs(d[i + k] - v) < 40)) {
          n++
          sx += (i / 4) % c.width
          sy += Math.floor(i / 4 / c.width)
        }
      return { n, x: n ? sx / n - c.width / 2 : 0, y: n ? sy / n - c.width / 2 : 0 }
    },
    [`data:image/png;base64,${shot.toString('base64')}`, want, size] as const,
  )
}

async function load(app: App, page: Page, features: { props: Record<string, unknown>; geometry: { type: string; coordinates: unknown } }[]) {
  const fc = { type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:2180' } }, features: features.map((f) => ({ type: 'Feature', properties: f.props, geometry: f.geometry })) }
  await app.open({ crs: 'EPSG:2180' }, App.view(E, N, 0.5, 2180))
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'znaki.geojson', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fc)) })
  await app.classes()
  const box = page.getByPlaceholder(/Działka, adres/)
  await box.fill(App.view(E, N, 0.5, 2180))
  await box.press('Enter')
  await page.waitForTimeout(500)
  await page.getByRole('tab', { name: 'Styl', exact: true }).click()
}
const point = (x: number, y: number) => ({ type: 'Point', coordinates: [E + x, N + y] })
const data = async (page: Page, name: string, text: string) => {
  const box = page.getByRole('textbox', { name: `Z danych: ${name}`, exact: true })
  await box.fill(text)
  await box.press('Enter')
}

test('wielkość, kolor i obrót z pól, znak z biblioteki i wielkość w metrach', async ({ app, page }) => {
  await load(app, page, [
    { props: { d: 10, k: '#ff0000', az: 0 }, geometry: point(-60, 0) },
    { props: { d: 30, k: '0,0,255', az: 90 }, geometry: point(0, 0) },
    { props: { d: 30, k: '#ff0000', az: 180 }, geometry: point(60, 0) },
  ])
  await page.getByRole('radio', { name: 'Jeden symbol' }).click()
  await page.getByText('Właściwości z danych').click()
  await data(page, 'Wielkość', 'd')
  await data(page, 'Kolor', 'k')
  // Koło o średnicy 30 px ma ok. dziewięć razy tyle pikseli co o średnicy 10 px.
  await expect.poll(async () => (await blob(app, [60, 0], [255, 0, 0])).n).toBe(0)
  await page.getByLabel('Krycie wypełnienia').fill('1')
  await expect.poll(async () => (await blob(app, [60, 0], [255, 0, 0])).n).toBeGreaterThan(400)
  const small = (await blob(app, [-60, 0], [255, 0, 0])).n
  expect(small).toBeGreaterThan(30)
  expect(small).toBeLessThan(110)
  expect((await blob(app, [0, 0], [0, 0, 255])).n).toBeGreaterThan(400)

  // Strzałka: grot w kierunku azymutu, więc środek ciężkości wypełnienia przesuwa się razem z nim.
  await page.getByLabel('Kształt punktu').selectOption({ label: 'Strzałka (kierunek)' })
  await data(page, 'Obrót [°]', 'az')
  await expect.poll(async () => (await blob(app, [0, 0], [0, 0, 255])).x).toBeGreaterThan(0.3)
  expect(Math.abs((await blob(app, [0, 0], [0, 0, 255])).y)).toBeLessThan(1.5)
  expect((await blob(app, [60, 0], [255, 0, 0])).y).toBeGreaterThan(0.3)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/znaki.png` })

  // 30 m w terenie przy 0,5 m na piksel to 60 px.
  await data(page, 'Wielkość', '30')
  await page.getByLabel('Kształt punktu').selectOption({ label: 'kwadrat' })
  const before = (await blob(app, [0, 0], [0, 0, 255], 100)).n
  await page.getByLabel('Jednostka').selectOption('m')
  await expect.poll(async () => (await blob(app, [0, 0], [0, 0, 255], 100)).n).toBeGreaterThan(before * 3)
})

test('własny znak SVG bez skryptów, zapis w projekcie', async ({ app, page }) => {
  await load(app, page, [{ props: { id: 1 }, geometry: point(0, 0) }])
  await page.getByRole('radio', { name: 'Jeden symbol' }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByLabel('Kształt punktu').selectOption('file')
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>window.zle = 1</script><rect width="10" height="10" fill="param(fill) #000" onload="window.zle = 1"/></svg>'
  await (await chooser).setFiles({ name: 'moj.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) })
  await expect(page.getByLabel('Kształt punktu')).toHaveValue('own')
  await expect.poll(async () => (await blob(app, [0, 0], [56, 189, 248])).n).toBeGreaterThan(300)
  expect(await page.evaluate(() => (window as { zle?: number }).zle)).toBeUndefined()
  const f = await app.save(() => page.keyboard.press('Control+s'))
  const style = Object.values(JSON.parse(f.bytes.toString()).gml[0].styles)[0] as { base: { image: string } }
  expect(style.base.image).toContain('viewBox="0 0 10 10"')
  expect(style.base.image).not.toContain('script')
})

test('etykieta przeciągnięta na mapie: linia do obiektu, cofnięcie, przeładowanie i przywrócenie', async ({ app, page }) => {
  await load(app, page, [{ props: { nazwa: 'STUDNIA' }, geometry: point(0, 0) }])
  await page.getByLabel('Etykiety').check()
  const box = page.getByRole('textbox', { name: 'Wyrażenie etykiety', exact: true })
  await box.fill('nazwa')
  await box.press('Enter')
  await page.getByLabel(/linia od przesuniętej/).check()
  const ink: [number, number, number] = [15, 23, 42]
  await expect.poll(async () => (await blob(app, [0, 5], ink, 40)).n).toBeGreaterThan(20)
  await page.getByRole('button', { name: 'Przesuwaj etykiety' }).click()
  const from = await app.at([E, N], [E, N + 5], 0.5)
  const to = await app.at([E, N], [E + 60, N + 45], 0.5)
  await page.mouse.move(...from)
  await page.mouse.down()
  await page.mouse.move(...to, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => (await blob(app, [60, 40], ink, 60)).n).toBeGreaterThan(60)
  await expect(page.getByRole('button', { name: 'Przywróć położenia (1)' })).toBeVisible()
  // Linia w połowie drogi.
  expect((await blob(app, [30, 20], ink, 20)).n).toBeGreaterThan(5)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/etykieta.png` })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await blob(app, [60, 40], ink, 60)).n).toBe(0)
  await page.keyboard.press('Control+y')
  await expect.poll(async () => (await blob(app, [60, 40], ink, 60)).n).toBeGreaterThan(60)
  await app.reload()
  await page.getByPlaceholder(/Działka, adres/).fill(App.view(E, N, 0.5, 2180))
  await page.getByPlaceholder(/Działka, adres/).press('Enter')
  await expect.poll(async () => (await blob(app, [60, 40], ink, 60)).n, { timeout: 15_000 }).toBeGreaterThan(60)
})

test('QML: znak SVG z pliku stylu, wielkość i obrót z danych, jednostki terenowe', async ({ app, page }) => {
  await load(app, page, [{ props: { d: 12, az: 90 }, geometry: point(0, 0) }])
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4" fill="param(fill) #fff"/></svg>').toString('base64')
  const o = (name: string, value: string) => `<Option name="${name}" value="${value}" type="QString"/>`
  const prop = (name: string, ...v: [string, string][]) => `<Option name="${name}" type="Map">${[['active', 'true'], ...v].map(([k, x]) => o(k, x)).join('')}</Option>`
  const qml = `<qgis><renderer-v2 type="singleSymbol"><symbols><symbol name="0" alpha="1"><layer class="SvgMarker" enabled="1"><Option type="Map">${o('name', `base64:${svg}`)}${o('size', '5')}${o('size_unit', 'MapUnit')}${o('color', '255,0,0,255')}</Option><data_defined_properties><Option type="Map">${o('name', '')}<Option name="properties" type="Map">${prop('size', ['type', '3'], ['expression', 'd * 2'])}${prop('angle', ['type', '2'], ['field', 'az'])}</Option></Option></data_defined_properties></layer></symbol></symbols></renderer-v2></qgis>`
  const c = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj styl' }).click()
  await (await c).setFiles({ name: 'znak.qml', mimeType: 'text/xml', buffer: Buffer.from(qml) })
  await expect(page.getByRole('textbox', { name: 'Z danych: Obrót [°]', exact: true })).toHaveValue('"az"')
  await expect(page.getByRole('textbox', { name: 'Z danych: Wielkość', exact: true })).toHaveValue('d * 2')
  await expect(page.getByLabel('Jednostka')).toHaveValue('m')
  // 24 m to 48 pikseli.
  await expect.poll(async () => Math.round(Math.sqrt((await blob(app, [0, 0], [255, 0, 0], 80)).n))).toBeGreaterThan(44)
  expect((await blob(app, [0, 0], [255, 0, 0], 80)).n).toBeLessThan(52 * 52)
})

test('znak w legendzie wydruku', async ({ app, page }) => {
  await load(app, page, [{ props: { id: 1 }, geometry: point(0, 0) }])
  await page.getByRole('radio', { name: 'Jeden symbol' }).click()
  await page.getByLabel('Kształt punktu').selectOption({ label: 'Hydrant' })
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Wydruki', exact: true }).click()
  await page.getByRole('dialog', { name: 'Wydruki' }).getByRole('button', { name: /^Mapa z legendą/ }).click()
  await expect(page.locator('image[width="4.4"][href^="data:image/png"]').first()).toBeAttached({ timeout: 20_000 })
  await page.waitForTimeout(1500)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/legenda.png` })
})
