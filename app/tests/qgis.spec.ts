// Otwieranie projektu QGIS. Plik `tests/data/qgis/projekt.qgz` zapisał QGIS 4.4.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { App, expect, test } from './app'
import { resolvePath, sourceOf } from '../src/lib/qgisproject'

const at = (p: string) => fileURLToPath(new URL(`./data/${p}`, import.meta.url))
const PROJECT = at('qgis/projekt.qgz')
const DATA = ['dwie-warstwy.gpkg', 'gaz.fgb', 'grunty.fgb', 'nmt.tif'].map((n) => at(`formats/${n}`))
const xml = { 'access-control-allow-origin': '*', 'content-type': 'text/xml' }
const layer = (n: string) => `<Layer queryable="1"><Name>${n}</Name><Title>${n}</Title><Style><Name>gruby</Name><Title>gruby</Title></Style></Layer>`

async function serve(page: Page) {
  const maps: URL[] = []
  await page.route(/uslugi\.test|kafle\.test/, (route) => {
    const u = new URL(route.request().url())
    const q = (k: string) => [...u.searchParams].find(([n]) => n.toUpperCase() === k)?.[1] ?? ''
    if (q('REQUEST') === 'GetMap') maps.push(u)
    if (q('REQUEST') === 'GetCapabilities' && u.pathname === '/wms')
      return route.fulfill({ headers: xml, body: `<?xml version="1.0"?><WMS_Capabilities version="1.3.0" xmlns="http://www.opengis.net/wms"><Service><Title>Próba</Title></Service><Capability><Request><GetMap><Format>image/png</Format></GetMap></Request><Layer><Title>M</Title><CRS>EPSG:2180</CRS>${layer('dzialki')}${layer('numery')}</Layer></Capability></WMS_Capabilities>` })
    if (q('REQUEST') === 'GetCapabilities')
      return route.fulfill({ headers: xml, body: '<?xml version="1.0"?><wfs:WFS_Capabilities version="2.0.0" xmlns:wfs="http://www.opengis.net/wfs/2.0"><wfs:FeatureTypeList><wfs:FeatureType><wfs:Name>ms:budynki</wfs:Name><wfs:Title>Budynki</wfs:Title><wfs:DefaultCRS>urn:ogc:def:crs:EPSG::2180</wfs:DefaultCRS></wfs:FeatureType></wfs:FeatureTypeList></wfs:WFS_Capabilities>' })
    return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '' })
  })
  return maps
}
async function openProject(app: App, page: Page) {
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Otwórz' }).click()
  await (await chooser).setFiles(PROJECT)
  return page.getByRole('dialog', { name: 'projekt.qgz' })
}
type Meta = { name: string; visible: boolean; opacity: number; styles: Record<string, { filter: string; base: { fill: string }; label: { on: boolean } }> }
/** Warstwy tak, jak zapamiętał je program. */
const stored = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Meta[]>((resolve, reject) => {
        const open = indexedDB.open('pikieta')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const r = open.result.transaction('gml').objectStore('gml').getAll()
          r.onsuccess = () => resolve(r.result)
          r.onerror = () => reject(r.error)
        }
      }),
  )
type Node = { ref: string; name?: string; visible?: boolean; open?: boolean; items?: Node[] }

test('projekt QGIS: warstwy, grupy, kolejność, wygląd, filtr, usługi i lista różnic', async ({ app, page }) => {
  const maps = await serve(page)
  await app.open()
  const d = await openProject(app, page)
  await expect(d.getByText('układ EPSG:2180', { exact: false })).toBeVisible()
  // Przeglądarka nie widzi plików obok projektu; usługi są gotowe od razu.
  await expect(d.getByRole('button', { name: 'Wczytaj (3)' })).toBeVisible()
  await expect(d.getByText('grunty.fgb · brak pliku')).toBeVisible()
  const chooser = page.waitForEvent('filechooser')
  await d.getByRole('button', { name: 'Wskaż pliki' }).click()
  await (await chooser).setFiles(DATA)
  await d.getByRole('button', { name: 'Wczytaj (7)' }).click()

  await expect(d.getByText('Warstwy na mapie: 7.', { exact: false })).toBeVisible()
  const note = (name: string) => d.locator('.notes li').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) })
  await expect(note('Tymczasowa')).toContainText('warstwa tymczasowa')
  await expect(note('Shapefile')).toContainText('brak pliku dzialki.shp')
  await expect(note('Projekt')).toContainText('Kompozycje wydruku (1)')
  await expect(note('Działki')).toHaveCount(0)
  await d.getByRole('button', { name: 'Zamknij' }).click()

  const ui = () => page.evaluate(() => JSON.parse(localStorage.getItem('pikieta.ui.v1') ?? '{}'))
  const names = async () => {
    const u = await ui()
    const label = (n: Node): unknown => (n.items ? [n.name, n.visible, n.items.map(label)] : n.ref === 'p' ? 'punkty' : n.ref[0])
    return (u.tree as Node[]).map(label)
  }
  await expect.poll(names).toEqual(['punkty', 'g', ['Grunty', true, ['g', 'g']], 'r', 's', 's', 's'])
  await expect.poll(async () => (await ui()).services.map((s: Record<string, string>) => [s.kind, s.label])).toEqual(expect.arrayContaining([['wms', 'Ewidencja WMS'], ['xyz', 'Kafle'], ['wfs', 'Budynki WFS']]))
  expect((await app.project()).crs).toBe('EPSG:2180')

  const layers = await stored(page)
  const grunty = layers.find((l) => l.name === 'Działki')!
  expect(grunty.opacity).toBe(0.5)
  const style = Object.values(grunty.styles)[0]
  expect(style.filter).toBe('"nr" <= 50')
  expect(style.base.fill).toBe('#00a000')
  expect(style.label.on).toBe(true)
  expect(layers.find((l) => l.name === 'Z GeoPackage')!.visible).toBe(false)
  // Styl składowej WMS trafia do zapytania, a krycie do nakładki.
  await expect.poll(() => maps.some((u) => /gruby/.test(u.search) && /EPSG(:|%3A)2180/.test(u.search))).toBe(true)
  await page.screenshot({ path: '../target/qgis.png' })
})

test('projekt QGIS upuszczony z danymi dokłada warstwy do bieżącego projektu', async ({ app, page }) => {
  await serve(page)
  await app.open()
  await app.loadLayer('egib.gml')
  const files = [PROJECT, DATA[1], DATA[2]].map((p) => ({ name: p.split('/').pop()!, data: readFileSync(p).toString('base64') }))
  await page.evaluate((list) => {
    const t = new DataTransfer()
    for (const f of list) t.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name))
    const o = { bubbles: true, cancelable: true, dataTransfer: t }
    document.body.dispatchEvent(new DragEvent('dragenter', o))
    document.body.dispatchEvent(new DragEvent('dragover', o))
    document.body.dispatchEvent(new DragEvent('drop', o))
  }, files)
  const d = page.getByRole('dialog', { name: 'projekt.qgz' })
  await expect(d.getByRole('radio', { name: 'Dodaj do bieżącego projektu' })).toBeChecked()
  for (const n of ['Ewidencja WMS', 'Kafle', 'Budynki WFS']) await d.getByRole('checkbox', { name: new RegExp(n) }).uncheck()
  await d.getByRole('button', { name: 'Wczytaj (2)' }).click()
  await expect(d.getByText('Warstwy na mapie: 2.', { exact: false })).toBeVisible()
  await d.getByRole('button', { name: 'Zamknij' }).click()
  await expect.poll(async () => (await stored(page)).map((l) => l.name).sort()).toEqual(['Działki', 'Gazociąg', 'egib.gml'])
})

test('plik, który nie jest projektem QGIS: komunikat i nic się nie zmienia', async ({ app, page }) => {
  await app.open()
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Otwórz' }).click()
  await (await chooser).setFiles({ name: 'zly.qgs', mimeType: '', buffer: Buffer.from('<html/>') })
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('zly.qgs nie jest projektem QGIS.')
})

test('źródła danych z projektu QGIS: pliki, usługi i powody odmowy', () => {
  expect(sourceOf('vector', 'ogr', './dane/a.gpkg|layername=dzialki|subset="nr" = \'1=2\'')).toEqual({ kind: 'file', path: './dane/a.gpkg', table: 'dzialki', filter: '"nr" = \'1=2\'', raster: false })
  expect(sourceOf('vector', 'ogr', '/vsizip/paczka.zip/w/a.shp')).toMatchObject({ kind: 'file', path: 'paczka.zip' })
  expect(sourceOf('vector', 'WFS', "url='https://a.test/wfs?x=1' typename='ms:b' version='2.0.0' srsname='EPSG:2180'")).toMatchObject({ service: 'wfs', url: 'https://a.test/wfs?x=1', names: ['ms:b'], version: '2.0.0' })
  expect(sourceOf('vector', 'OAPIF', "url='https://a.test/ogc' typename='b'")).toMatchObject({ service: 'oapif', names: ['b'] })
  expect(sourceOf('raster', 'wms', 'contextualWMSLegend=0&crs=EPSG:2180&layers=a&styles&tileMatrixSet=EPSG:2180&url=https://a.test/wmts')).toMatchObject({ service: 'wmts', names: ['a'], crs: 'EPSG:2180' })
  for (const [p, raw] of [['postgres', "dbname='x' host=y"], ['memory', 'Point?crs=EPSG:2180'], ['virtual', '?query=x'], ['ogr', 'https://a.test/x.geojson']]) expect(sourceOf('vector', p, raw).kind).toBe('none')
  expect(resolvePath('../dane/a.gpkg', '/home/x/projekty/p.qgz')).toBe('/home/x/dane/a.gpkg')
  expect(resolvePath('./a.gpkg', 'C:\\praca\\p.qgz')).toBe('C:\\praca\\a.gpkg')
  expect(resolvePath('D:/b/a.gpkg', 'C:\\praca\\p.qgz')).toBe('D:/b/a.gpkg')
})
