// Wykresy na obiektach: koło i słupki z pól liczbowych, skala, legenda, wydruk i import z QGIS.
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'
import { chartSize, newChart, readChart, scaleExpr } from '../src/lib/chart'

const box = (x: number, y: number) => ({ type: 'Polygon', coordinates: [[[x, y], [x + 40, y], [x + 40, y + 40], [x, y + 40], [x, y]]] })
/** Dwa kwadraty: 3 do 1 i 0 do 4; trzeci bez danych. */
const FILE = JSON.stringify({
  type: 'FeatureCollection',
  crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::2178' } },
  features: [
    { type: 'Feature', geometry: box(7500800, 5788400), properties: { nazwa: 'A', lasy: 3, pola: 1 } },
    { type: 'Feature', geometry: box(7500900, 5788400), properties: { nazwa: 'B', lasy: 0, pola: 16 } },
    { type: 'Feature', geometry: box(7501000, 5788400), properties: { nazwa: 'C', lasy: null, pola: null } },
  ],
})
const CENTER: [number, number] = [7500920, 5788420]
const RES = 0.5
const VIEW = App.view(CENTER[0], CENTER[1], RES)

async function pixel(page: Page, [x, y]: [number, number]) {
  const shot = await page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 } })
  return page.evaluate(async (url) => {
    const img = new Image()
    img.src = url
    await img.decode()
    const c = document.createElement('canvas')
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, `data:image/png;base64,${shot.toString('base64')}`)
}

test('wielkość wykresu: pole koła rośnie z sumą, puste wartości nie rysują nic', () => {
  const parts = ['"a"', '"b"'].map((expr) => ({ expr, label: expr, color: '#112233' }))
  const pie = { ...newChart(), parts, size: 40, bySum: true, max: 16 }
  expect(chartSize(pie, [16, 0])).toBe(40)
  expect(chartSize(pie, [3, 1])).toBe(20)
  expect(chartSize(pie, [null, null])).toBe(0)
  expect(chartSize(pie, [-5, 0])).toBe(0)
  expect(chartSize({ ...pie, bySum: false }, [3, 1])).toBe(40)
  expect(scaleExpr(pie)).toContain('("a") > 0')
  expect(readChart({ kind: 'x', parts: [{ expr: '"a"', color: 'zly' }, null], size: 9999 })).toMatchObject({ kind: 'pie', size: 400, parts: [{ expr: '"a"', color: '#64748b' }] })
})

async function ready(app: App, page: Page) {
  await app.open({ ui: { basemap: 'none' } }, VIEW)
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'gminy.geojson', mimeType: '', buffer: Buffer.from(FILE) })
  await app.openLayer('gminy.geojson')
  await page.getByRole('tab', { name: 'Styl', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Wykres' }).check()
  for (const f of ['lasy', 'pola']) await page.getByLabel('Dodaj pole do wykresu').selectOption(f)
  await expect(page.getByLabel(/^Nazwa części/)).toHaveCount(2)
}

test('koło: udziały na mapie, wielkość według sumy, zapis, legenda i wydruk', async ({ app, page }) => {
  await ready(app, page)
  await page.getByLabel('Średnica', { exact: true }).fill('60')
  await page.getByLabel('Średnica', { exact: true }).press('Enter')
  await page.getByLabel('wielkość według sumy').check()
  await expect(page.getByLabel('Średnica dla sumy')).toHaveValue('16')
  const colors = (await page.locator('input[type=color][aria-label^="Kolor: "]').evaluateAll((l) => l.map((e) => (e as HTMLInputElement).value))).map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)))
  await app.saved()
  await page.goto(VIEW)
  await app.ready()
  const a = await app.at(CENTER, [7500820, 5788420], RES)
  const b = await app.at(CENTER, [7500920, 5788420], RES)
  // B: same pola, koło o średnicy 60 px. A: suma 4 z 16, więc średnica 30 px; ćwiartka „pola” jest z lewej u góry.
  await expect.poll(() => pixel(page, [b[0] + 24, b[1]])).toEqual(colors[1])
  await expect.poll(() => pixel(page, [a[0] + 8, a[1] + 3])).toEqual(colors[0])
  expect(await pixel(page, [a[0] - 5, a[1] - 5])).toEqual(colors[1])
  expect(await pixel(page, [a[0] + 24, a[1]])).not.toEqual(colors[0])
  const panel = await app.layers()
  await expect(panel.getByRole('list', { name: 'Legenda wykresu: gminy.geojson' }).getByRole('listitem')).toHaveText(['lasy', 'pola'])
  await page.screenshot({ path: '../target/wykresy.png' })
})

test('słupki: wspólna skala w warstwie', async ({ app, page }) => {
  await ready(app, page)
  await page.getByLabel('Rodzaj wykresu').selectOption('bars')
  await expect(page.getByLabel('Wysokość dla wartości')).toHaveValue('16')
  await page.screenshot({ path: '../target/slupki.png' })
})

test('wydruk: te same koła na arkuszu i opis w legendzie', async ({ app, page }) => {
  test.slow()
  await ready(app, page)
  await page.getByLabel('Średnica', { exact: true }).fill('60')
  await page.getByLabel('Średnica', { exact: true }).press('Enter')
  await page.getByLabel('wielkość według sumy').check()
  await app.saved()
  await page.goto(VIEW)
  await app.ready()
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Wydruki' }).click()
  const d = page.getByRole('dialog', { name: 'Wydruki' })
  await d.getByRole('button', { name: /^Mapa z legendą/ }).click()
  await expect(d.locator('.sheet svg image')).toHaveCount(1, { timeout: 20_000 })
  await expect(d.locator('.sheet')).toContainText('koło 15,9 mm = 16')
  await app.saved()
  /** Udział pikseli w barwie na odcinku przez środek obiektu: szerokość koła na papierze [mm]. */
  const wide = (e: number, color: number[]) =>
    page.evaluate(
      async ([e, n, color]) => {
        const layout = JSON.parse(localStorage.getItem('pikieta.project.v1')!).layouts[0]
        const m = layout.items.find((i: { type: string }) => i.type === 'map')
        const el = document.querySelector<SVGImageElement>('.sheet svg image')!
        const img = new Image()
        img.src = el.getAttribute('href')!
        await img.decode()
        const c = document.createElement('canvas')
        ;[c.width, c.height] = [img.width, img.height]
        const g = c.getContext('2d')!
        g.drawImage(img, 0, 0)
        const at = (name: string) => Number(el.getAttribute(name))
        const k = img.width / at('width')
        const x = (m.x + m.w / 2 + (((e as number) - m.center[0]) * 1000) / m.scale - at('x')) * k
        const y = (m.y + m.h / 2 - (((n as number) - m.center[1]) * 1000) / m.scale - at('y')) * k
        // Wiersz milimetr poniżej środka: u A omija ćwiartkę „pola”.
        const row = g.getImageData(0, Math.round(y + k), img.width, 1).data
        let count = 0
        for (let i = Math.max(0, Math.round(x - 12 * k)); i < x + 12 * k; i++) if ((color as number[]).every((v, j) => Math.abs(row[4 * i + j] - v) < 12)) count++
        return count / k
      },
      [e, 5788420, color] as const,
    )
  const [woods, fields] = [[78, 121, 167], [242, 142, 43]]
  await expect.poll(() => wide(7500920, fields), { timeout: 20_000 }).toBeGreaterThan(14.8)
  expect(await wide(7500920, fields)).toBeLessThan(16.2)
  expect(await wide(7500820, woods)).toBeGreaterThan(6.8)
  expect(await wide(7500820, woods)).toBeLessThan(8.2)
  await page.screenshot({ path: '../target/wykresy-druk.png' })
})

test('wykres ze stylu QGIS: pola, barwy, wielkość w milimetrach', async ({ app, page }) => {
  await ready(app, page)
  // Zapis wykresu w postaci, w jakiej robi to QGIS 4.4.
  const qml = `<!DOCTYPE qgis><qgis version="4.4.0"><renderer-v2 type="singleSymbol"><symbols><symbol type="fill" name="0" alpha="1"><layer class="SimpleFill" enabled="1"><Option type="Map"><Option name="color" type="QString" value="255,255,255,255"/></Option></layer></symbol></symbols></renderer-v2>
<LinearlyInterpolatedDiagramRenderer attributeLegend="1" classificationField="pola" diagramType="Pie" lowerHeight="-1" upperHeight="15" upperValue="500" upperWidth="15"><DiagramCategory enabled="1" height="12" width="12" sizeType="MM" scaleBasedVisibility="0" scaleDependency="Area"><attribute color="#ff0000" colorOpacity="1" field="&quot;lasy&quot;" label="Lasy"/><attribute color="#00aa00" colorOpacity="1" field="&quot;pola&quot;" label=""/></DiagramCategory></LinearlyInterpolatedDiagramRenderer></qgis>`
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj styl' }).click()
  await (await chooser).setFiles({ name: 'styl.qml', mimeType: '', buffer: Buffer.from(qml) })
  await expect(page.getByLabel(/^Nazwa części/).nth(0)).toHaveValue('Lasy')
  await expect(page.getByLabel(/^Nazwa części/).nth(1)).toHaveValue('pola')
  await expect(page.getByLabel('Kolor: Lasy')).toHaveValue('#ff0000')
  await expect(page.getByLabel('Średnica', { exact: true })).toHaveValue('57')
  await expect(page.getByLabel('Średnica dla sumy')).toHaveValue('500')
})
