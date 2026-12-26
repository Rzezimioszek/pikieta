// GeoPDF: położenie mapy zapisane w PDF z wydruku (także obróconej i w serii) i odczytane z powrotem na mapę.
import { deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import { readMaps, writeMaps } from '../src/lib/geopdf'
import { App, expect, test } from './app'

test.slow()
const VIEW = App.view(637240, 486760, 0.5, 2180)

test('odczyt z cudzych plików: obiekty spakowane, odwołania, inny układ odniesienia', async () => {
  const obj = (n: number, s: string) => `${n} 0 obj\n${s}\nendobj\n`
  const geo = '/BBox [30 700 10 100] /Name (Mapa \\(1\\)) /Measure 9 0 R'
  const measure = '<< /Type /Measure /Subtype /GEO % uwaga\n/GPTS [52 21 52.1 21 52.1 21.2 52 21.2] /GCS << /Type /PROJCS /EPSG 2180 /WKT (GEOGCS["x",DATUM["Pulkovo_1942",SPHEROID["K",1,2]]]) >> >>'
  const inner = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>', measure]
  let at = 0
  const head = [1, 2, 9].map((n, i) => { const h = `${n} ${at}`; at += inner[i].length + 1; return h }).join(' ') + ' '
  const pack = deflateSync(Buffer.from(head + inner.join(' '), 'latin1'))
  const file = Buffer.concat([
    Buffer.from('%PDF-1.7\n' + obj(3, '<< /Type /Page /Parent 2 0 R >>') + obj(4, `<< /Type /Page /Parent 2 0 R /VP [<< /Type /Viewport ${geo} >> << /BBox [0 0 1 1] /Measure << /Subtype /RL >> >>] >>`) + `7 0 obj\n<< /Type /ObjStm /N 3 /First ${head.length} /Filter /FlateDecode /Length ${pack.length} >>\nstream\n`, 'latin1'),
    pack,
    Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
  ])
  const maps = await readMaps(new Uint8Array(file))
  expect(maps.map((m) => m.length)).toEqual([0, 1])
  expect(maps[1][0]).toMatchObject({ name: 'Mapa (1)', box: [10, 100, 30, 700], epsg: 2180, datum: 'Pulkovo_1942' })
  expect(maps[1][0].points[2]).toEqual({ at: [1, 1], geo: [52.1, 21.2] })
  expect(await readMaps(new TextEncoder().encode('%PDF-1.4 nic'))).toEqual([])
  await expect(writeMaps(new TextEncoder().encode('%PDF-1.4 nic'), [maps[1]])).rejects.toThrow('położenia mapy')
})

test('wydruk z obróconą mapą wraca na mapę we właściwym miejscu', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await app.loadLayer('grunty.fgb')
  await app.classes()
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Wydruki' }).click()
  const d = page.getByRole('dialog', { name: 'Wydruki' })
  await d.getByRole('button', { name: /^Mapa z legendą/ }).click()
  await d.getByRole('button', { name: 'Mapa', exact: true }).first().press('Enter')
  await d.getByLabel('Skala 1:').fill('5000')
  await d.getByLabel('Skala 1:').press('Enter')
  await d.getByLabel('Obrót w prawo [g]').fill('30')
  await d.getByLabel('Obrót w prawo [g]').press('Enter')
  await app.saved()
  const f = await app.save(() => d.getByRole('button', { name: 'Zapisz PDF' }).click())
  if (process.env.ZRZUT) writeFileSync(`${process.env.ZRZUT}/geo.pdf`, f.bytes)
  const [[m]] = await readMaps(new Uint8Array(f.bytes))
  expect(m).toMatchObject({ name: 'Mapa', epsg: 2180 })
  expect(m.points).toHaveLength(4)
  const layout = (await app.project()).layouts[0]
  const item = layout.items.find((i: { type: string }) => i.type === 'map')
  expect(m.box[2] - m.box[0]).toBeCloseTo((item.w * 72) / 25.4, 2)

  // Ten sam plik wczytany do programu: raster o środku i skali mapy z wydruku.
  await d.getByRole('button', { name: 'Zamknij' }).first().click()
  const panel = await app.layers()
  const chooser = page.waitForEvent('filechooser')
  await panel.getByRole('button', { name: 'Dodaj plik' }).click()
  await (await chooser).setFiles({ name: 'mapa.pdf', mimeType: 'application/pdf', buffer: f.bytes })
  await expect(page.locator('.scan .pdf')).toContainText('Ta strona ma zapisane położenie mapy „Mapa”.')
  await page.getByLabel('Rozdzielczość [DPI]').selectOption('150')
  await page.getByRole('button', { name: 'Wczytaj na mapę' }).click()
  await app.toast(/mapa_2180\.tif: skan jest na mapie, błąd średni 0/)
  const e = await page.evaluate(() => JSON.parse(localStorage.getItem('pikieta.ui.v1')!).tree.map((n: { ref: string }) => n.ref))
  expect(e.some((r: string) => r.startsWith('r:'))).toBe(true)
  // Kalibracja: środek ramki to środek mapy z wydruku, a odchyłki są zerowe.
  const targets = await page.locator('.scan .points input.to').evaluateAll((l) => l.map((i) => (i as HTMLInputElement).value.split(' ').map(Number)))
  const mid = [0, 1].map((k) => targets.reduce((s, t) => s + t[k], 0) / 4)
  expect(mid[0]).toBeCloseTo(item.center[1], 1)
  expect(mid[1]).toBeCloseTo(item.center[0], 1)
  // Skala: przekątna ramki w terenie.
  expect(Math.hypot(targets[2][0] - targets[0][0], targets[2][1] - targets[0][1])).toBeCloseTo(Math.hypot(item.w, item.h) * 5, 0)
})
