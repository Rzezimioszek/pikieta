// Wydruki: skala i treść mapy na arkuszu, PDF z prawdziwym rozmiarem strony, seria arkuszy, wykaz na kilku
// stronach, zapis w projekcie. Podgląd i PDF powstają z tego samego SVG.
import type { Locator, Page } from '@playwright/test'
import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { App, expect, test } from './app'

test.slow()
const VIEW = App.view(637240, 486760, 0.5, 2180)

async function editor(app: App, template: string): Promise<Locator> {
  await app.tab('Mapa')
  await app.page.locator('#ribbon-panel').getByRole('button', { name: 'Wydruki' }).click()
  const d = app.page.getByRole('dialog', { name: 'Wydruki' })
  await d.getByRole('button', { name: new RegExp(`^${template}`) }).click()
  return d
}
/** Kolor obrazu mapy w punkcie terenu, przeliczony przez położenie i skalę elementu na arkuszu. */
const pixel = (page: Page, e: number, n: number) =>
  page.evaluate(
    async ([e, n]) => {
      const layout = JSON.parse(localStorage.getItem('pikieta.project.v1')!).layouts[0]
      const m = layout.items.find((i: { type: string }) => i.type === 'map')
      const el = document.querySelector<SVGImageElement>('.sheet svg image')!
      const img = new Image()
      img.src = el.getAttribute('href')!
      await img.decode()
      const g = document.createElement('canvas')
      ;[g.width, g.height] = [img.width, img.height]
      const c = g.getContext('2d')!
      c.drawImage(img, 0, 0)
      const at = (name: string) => Number(el.getAttribute(name))
      const [de, dn] = [((e - m.center[0]) * 1000) / m.scale, ((n - m.center[1]) * 1000) / m.scale]
      const [cos, sin] = [Math.cos((m.turn * Math.PI) / 200), Math.sin((m.turn * Math.PI) / 200)]
      const x = (m.x + m.w / 2 + de * cos + dn * sin - at('x')) / at('width')
      const y = (m.y + m.h / 2 - dn * cos + de * sin - at('y')) / at('height')
      // Najciemniejszy piksel w okolicy: linia ma ułamek milimetra.
      const d = c.getImageData(Math.round(x * img.width) - 1, Math.round(y * img.height) - 1, 3, 3).data
      let best = [255, 255, 255]
      for (let i = 0; i < d.length; i += 4) if (d[i] < best[0]) best = [d[i], d[i + 1], d[i + 2]]
      return best
    },
    [e, n],
  )
/** Strony PDF: rozmiary w punktach. Obiekty stron bywają w skompresowanych strumieniach. */
function sizes(pdf: Buffer): number[][] {
  let text = pdf.toString('latin1')
  for (let at = text.indexOf('stream\n'); at >= 0; at = text.indexOf('stream\n', at + 1)) {
    try {
      text += inflateSync(pdf.subarray(at + 7)).toString('latin1')
    } catch {
      // Strumień innego rodzaju (obraz, krój pisma).
    }
    if (at + 7 >= pdf.length) break
  }
  // Strona z położeniem mapy jest w pliku dwa razy: liczy się ostatnia wersja obiektu.
  const pages = new Map([...text.matchAll(/(\d+) 0 obj\s*<<[^>]*?\/MediaBox ?\[ ?0 0 ([\d.]+) ([\d.]+) ?\]/g)].map((m) => [m[1], [Number(m[2]), Number(m[3])]]))
  return [...pages.values()]
}

test('mapa na arkuszu: skala, warstwy z plików, siatka i PDF', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await app.loadLayer('grunty.fgb')
  await app.classes()
  await app.loadLayer('gaz.fgb')
  await app.classes()
  const d = await editor(app, 'Mapa z legendą')
  await expect(d.locator('.sheet svg image')).toHaveCount(1, { timeout: 20_000 })
  await d.getByRole('button', { name: 'Mapa', exact: true }).first().press('Enter')
  await d.getByLabel('Skala 1:').fill('5000')
  await d.getByLabel('Skala 1:').press('Enter')
  await expect(d.locator('.sheet')).toContainText('1:5000')
  await expect(d.locator('.sheet')).toContainText('637 000')
  await app.saved()
  // Środek pierwszego odcinka gazociągu (637065, 486677,5) i miejsce poza działkami.
  await expect.poll(async () => (await pixel(page, 637065, 486677.5))[0], { timeout: 20_000 }).toBeLessThan(120)
  expect((await pixel(page, 636900, 486760))[0], 'poza działkami tło jest białe').toBe(255)
  await expect(d.locator('.sheet')).toContainText('grunty')

  const f = await app.save(() => d.getByRole('button', { name: 'Zapisz PDF' }).click())
  expect(f.name).toBe('Mapa z legendą.pdf')
  expect(f.bytes.subarray(0, 5).toString()).toBe('%PDF-')
  const [[w, h]] = sizes(f.bytes)
  expect([w, h].map(Math.round)).toEqual([842, 595])
})

test('obrót mapy: treść, siatka i strzałka północy obracają się razem', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await app.loadLayer('grunty.fgb')
  await app.classes()
  await app.loadLayer('gaz.fgb')
  await app.classes()
  const d = await editor(app, 'Mapa z legendą')
  await d.getByRole('button', { name: 'Mapa', exact: true }).first().press('Enter')
  await d.getByLabel('Skala 1:').fill('5000')
  await d.getByLabel('Skala 1:').press('Enter')
  await d.getByLabel('Obrót w prawo [g]').fill('40')
  await d.getByLabel('Obrót w prawo [g]').press('Enter')
  await expect(d.locator('.sheet svg g[transform^="rotate(36 "]')).toHaveCount(1)
  await app.saved()
  await expect.poll(async () => (await pixel(page, 637065, 486677.5))[0], { timeout: 20_000 }).toBeLessThan(120)
  await expect(d.locator('.sheet')).toContainText('637 000')
  if (process.env.ZRZUT) {
    await page.waitForTimeout(1500)
    await page.screenshot({ path: `${process.env.ZRZUT}/obrot.png` })
  }
})

test('wykres z atrybutów: liczba, powierzchnia, udziały i zapis w projekcie', async ({ app, page }) => {
  // Kwadraty 10 × 10, 20 × 20 i 30 × 30 m w dwóch grupach oraz osiem pojedynczych grup.
  const box = (kind: string, x: number, s: number) => ({ type: 'Feature', properties: { uzytek: kind }, geometry: { type: 'Polygon', coordinates: [[[x, 486700], [x + s, 486700], [x + s, 486700 + s], [x, 486700 + s], [x, 486700]]] } })
  const features = [box('las', 637000, 10), box('las', 637020, 20), box('łąka', 637050, 30), ...'ABCDEFGH'.split('').map((k, i) => box(k, 637100 + 10 * i, 5))]
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'uzytki.geojson', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:2180' } }, features })) })
  await app.classes()
  const d = await editor(app, 'Pusty arkusz')
  await d.getByRole('button', { name: 'Wykres', exact: true }).click()
  await d.getByLabel('Grupy według pola').selectOption('uzytek')
  const s = d.locator('.sheet')
  await expect(s).toContainText('łąka')
  await d.getByRole('combobox', { name: 'Wartość', exact: true }).selectOption('$area')
  await expect(s).toContainText('900 m²')
  await expect(s).toContainText('500 m²')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/wykres1.png` })
  await d.getByLabel('Rodzaj').selectOption('pie')
  await d.getByLabel('udział w procentach').check()
  // 900 z 1600 m²; koło ma najwyżej sześć wycinków, reszta razem.
  await expect(s).toContainText('56,3%')
  await expect(s).toContainText('pozostałe (5)')
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/wykres2.png` })
  const f = await app.save(() => d.getByRole('button', { name: 'Zapisz PDF' }).click())
  expect(sizes(f.bytes)).toHaveLength(1)
  expect((await app.project()).layouts[0].items[0]).toMatchObject({ type: 'chart', field: 'uzytek', value: '$area', kind: 'pie', percent: true })
})

test('elementy: przesunięcie, tekst bez wykonania znaczników, zapis w projekcie i cofanie', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  const d = await editor(app, 'Pusty arkusz')
  await d.getByRole('button', { name: 'Tekst', exact: true }).click()
  await d.getByLabel('Treść').fill('<img src=x onerror="window.zle=1"> {uklad} {nieznane}')
  await expect(d.locator('.sheet svg text')).toHaveText(['<img src=x onerror="window.zle=1"> PL-1992', '{nieznane}'])
  expect(await page.evaluate(() => 'zle' in window)).toBe(false)
  const item = d.locator('.item')
  const b = (await item.boundingBox())!
  await page.mouse.move(b.x + 20, b.y + 8)
  await page.mouse.down()
  await page.mouse.move(b.x + 120, b.y + 58, { steps: 4 })
  await page.mouse.up()
  await item.press('Shift+ArrowRight')
  const [x, y] = [Number(await d.getByLabel('X [mm]').inputValue()), Number(await d.getByLabel('Y [mm]').inputValue())]
  expect(x).toBeGreaterThan(40)
  expect(y).toBeGreaterThan(25)
  await d.getByRole('button', { name: 'Zamknij' }).click()
  await app.reload()
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Wydruki' }).click()
  await page.getByRole('dialog', { name: 'Wydruki' }).locator('.item').press('Enter')
  await expect(page.getByRole('dialog', { name: 'Wydruki' }).getByLabel('X [mm]')).toHaveValue(String(x))
})

test('seria: osobny arkusz dla każdej działki i siatka arkuszy', async ({ app }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await app.loadLayer('grunty.fgb')
  await app.classes()
  const d = await editor(app, 'Karta działki')
  await d.getByRole('combobox', { name: 'Podział' }).selectOption('features')
  await expect(d.getByRole('alert')).toContainText('Wybierz warstwę')
  await d.getByRole('combobox', { name: 'Warstwa' }).selectOption({ label: 'grunty.fgb' })
  await d.getByLabel('skala dobrana do obiektu').check()
  await expect(d.getByText('Strona 1 z 96')).toBeVisible()
  await expect(d.locator('.sheet')).toContainText('Działka 1/2')
  await d.getByRole('button', { name: 'Następna strona' }).click()
  await expect(d.locator('.sheet')).toContainText('Działka 2/3')

  await d.getByRole('combobox', { name: 'Podział' }).selectOption('grid')
  await d.getByRole('combobox', { name: 'Obszar' }).selectOption('layer')
  await d.getByRole('button', { name: 'Mapa', exact: true }).first().press('Enter')
  await d.getByLabel('Skala 1:').fill('1000')
  await d.getByLabel('Skala 1:').press('Enter')
  // Obszar ok. 490 × 330 m; mapa pokazuje 267 × 128 m, z zakładką 5%.
  await expect(d.getByText(/Strona \d z 6/)).toBeVisible()
  const f = await app.save(() => d.getByRole('button', { name: 'Zapisz PDF' }).click())
  expect(sizes(f.bytes)).toHaveLength(6)
})

test('długi wykaz i raport przechodzą na następne strony', async ({ app, page }) => {
  const points = Array.from({ length: 200 }, (_, i) => ({ id: String(i + 1), x: 486600 + i, y: 637000 + i, h: null, code: '' }))
  await app.open({ crs: 'EPSG:2180', points }, VIEW)
  const d = await editor(app, 'Wykaz współrzędnych')
  await expect(d.getByText('Strona 1 z').last()).toBeVisible()
  const total = Number(/z (\d+)/.exec((await d.locator('.pager').textContent())!)![1])
  expect(total).toBeGreaterThan(2)
  for (let k = 1; k < total; k++) await d.getByRole('button', { name: 'Następna strona' }).click()
  await expect(d.locator('.sheet')).toContainText('486799.00')
  await d.getByRole('button', { name: 'Nowy' }).click()
  await d.getByRole('button', { name: /^Raport z obliczeń/ }).click()
  await expect(d.locator('.sheet')).toContainText('Raport jest pusty')
  await page.keyboard.press('Escape')
})

/** Czerwony obraz PNG o podanym rozmiarze: WMS odpowiada zawsze w rozmiarze z zapytania. */
function red(w: number, h: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const [len, crc] = [Buffer.alloc(4), Buffer.alloc(4)]
    len.writeUInt32BE(data.length)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head.set([8, 2], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, Buffer.from([255, 0, 0]))])
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))])
}

test('obraz WMS jest na arkuszu, a o niedostępnej usłudze mówi komunikat', async ({ app, page }) => {
  await page.route('https://dziala.example/**', (route) => {
    const q = new URL(route.request().url()).searchParams
    return route.fulfill({ body: red(Number(q.get('WIDTH')), Number(q.get('HEIGHT'))), contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } })
  })
  const service = (id: string) => ({ id, kind: 'wms', label: `Usługa ${id}`, group: '', url: `https://${id}.example/wms`, layers: 'a', cors: true, attribution: `Autor ${id}`, user: true })
  await app.open({ crs: 'EPSG:2180', ui: { services: [service('dziala'), service('zepsuta')], layers: [{ id: 'dziala', visible: true, opacity: 1 }, { id: 'zepsuta', visible: true, opacity: 1 }] } }, VIEW)
  const d = await editor(app, 'Mapa z legendą')
  await expect(d.getByText('Brakuje na mapie: Usługa zepsuta')).toBeVisible({ timeout: 20_000 })
  await expect(d.getByText('Usługa dziala:')).toHaveCount(0)
  await expect(d.locator('.sheet')).toContainText('Źródła danych: Autor')
  await app.saved()
  const [r, g] = await pixel(page, 637240, 486760)
  expect(r).toBeGreaterThan(240)
  expect(g).toBeLessThan(20)
})
