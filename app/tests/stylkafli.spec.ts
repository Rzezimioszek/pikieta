// Kafle wektorowe ze stylem źródła (style.json): wyrażenia, przycinanie do kafla, wygląd na mapie w PL-2000 i wydruk.
import { PbfWriter } from 'pbf'
import { App, expect, test } from './app'
import { color, compile, compileFilter, compileValue, css, type Ctx } from '../src/lib/mapexpr'
import { compileStyle, spriteFile, type StyleJson } from '../src/lib/mapstyle'
import { clipPolygons, outlines } from '../src/lib/tileclip'

const ctx = (p: Record<string, unknown> = {}, z = 10, more: Partial<Ctx> = {}): Ctx => ({ p, z, g: 'LineString', ...more })

test('wyrażenia stylu', () => {
  const ev = (e: unknown, c = ctx()) => compile(e)(c)
  expect(ev(['interpolate', ['linear'], ['zoom'], 8, 0, 12, 4])).toBe(2)
  // Podstawa 2: w połowie przedziału 8–12 udział (2²−1)/(2⁴−1) = 0,2.
  expect(ev(['interpolate', ['exponential', 2], ['zoom'], 8, 0, 12, 10])).toBeCloseTo(2, 9)
  expect(ev(['interpolate', ['linear'], ['zoom'], 0, '#000', 20, '#fff'])).toBe('rgba(128,128,128,1)')
  expect(ev(['interpolate', ['linear'], ['zoom'], 12, 3, 14, 5])).toBe(3)
  expect(ev(['step', ['get', 'n'], 'a', 5, 'b', 9, 'c'], ctx({ n: 5 }))).toBe('b')
  expect(ev(['match', ['get', 'k'], ['x', 'y'], 1, 'z', 2, 3], ctx({ k: 'y' }))).toBe(1)
  expect(ev(['match', ['get', 'k'], ['x', 'y'], 1, 'z', 2, 3], ctx({}))).toBe(3)
  expect(ev(['case', ['has', 'a'], 'jest', ['==', ['zoom'], 10], 'dziesięć', 'nic'])).toBe('dziesięć')
  expect(ev(['coalesce', ['get', 'name:pl'], ['get', 'name']], ctx({ name: 'Wisła' }))).toBe('Wisła')
  expect(ev(['coalesce', ['image', 'a'], ['image', 'b']], ctx({}, 10, { images: new Set(['b']) }))).toBe('b')
  expect(ev(['concat', ['get', 'ref'], ' ', ['to-string', ['+', 1, 2]]], ctx({ ref: 'S8' }))).toBe('S8 3')
  expect(ev(['let', 'x', ['*', 2, 3], ['-', ['var', 'x'], 1]])).toBe(5)
  expect(ev(['in', 'b', ['literal', ['a', 'b']]])).toBe(true)
  expect(ev(['>', ['get', 'n'], 3], ctx({ n: '5' }))).toBe(false)
  expect(() => compile(['line-progress'])).toThrow('line-progress')
})

test('starszy zapis filtrów i funkcji', () => {
  const pass = (f: unknown, p: Record<string, unknown>) => compileFilter(f)(ctx(p))
  expect(pass(['all', ['==', '$type', 'LineString'], ['in', 'class', 'a', 'b'], ['!has', 'bridge']], { class: 'b' })).toBe(true)
  expect(pass(['all', ['==', 'class', 'a'], ['!=', 'x', 1]], { class: 'a' })).toBe(true)
  expect(pass(['none', ['==', 'class', 'a']], { class: 'a' })).toBe(false)
  expect(pass(['>=', 'n', 3], { n: 3 })).toBe(true)
  expect(pass(['==', ['get', 'class'], 'a'], { class: 'a' })).toBe(true)
  const at = (v: unknown, p = {}, z = 10) => compileValue(v, true, true)(ctx(p, z))
  expect(at({ base: 1, stops: [[8, 0], [12, 4]] })).toBe(2)
  expect(at({ property: 'k', type: 'categorical', stops: [['a', 'red'], ['b', 'blue']], default: 'gray' }, { k: 'b' })).toBe('blue')
  expect(at({ stops: [[8, 'butt'], [10, 'round']] })).toBe('round')
  expect(at('{name} {ref}', { name: 'Prosta', ref: 7 })).toBe('Prosta 7')
  expect(at(['Noto Sans Bold'])).toEqual(['Noto Sans Bold'])
  expect(color('hsl(120, 100%, 25%)')).toEqual([0, 128, 0, 1])
  expect(css(color('#11223380')!)).toBe('rgba(17,34,51,0.502)')
  expect(spriteFile('https://a.test/s?key=1', 2, 'png')).toBe('https://a.test/s@2x.png?key=1')
})

test('przycinanie do kafla: bez zapasu i bez obrysu na styku', () => {
  const square = [[[[-5, 2], [5, 2], [5, 6], [-5, 6], [-5, 2]]]]
  const cut = clipPolygons(square, [0, 0, 10, 10])
  expect(cut).toEqual([[[[0, 2], [5, 2], [5, 6], [0, 6], [0, 2]]]])
  const edge = outlines(cut, [0, 0, 10, 10])
  expect(edge).toHaveLength(1)
  expect(edge[0]).toHaveLength(4)
  expect(clipPolygons(square, [20, 0, 30, 10])).toEqual([])
})

const STYLE: StyleJson = {
  version: 8,
  name: 'Próbny',
  sources: { k: { type: 'vector', url: '/kafle.json' }, r: { type: 'raster', tiles: ['https://styl.test/r/{z}/{x}/{y}.png'] } },
  sprite: 'https://styl.test/znaki',
  layers: [
    { id: 'tlo', type: 'background', paint: { 'background-color': '#eeffee' } },
    { id: 'zdjecie', type: 'raster', source: 'r' },
    // Lewa połowa kafla jest wodą, prawa lasem: barwa zależy od pola.
    { id: 'pola', type: 'fill', source: 'k', 'source-layer': 'pola', paint: { 'fill-color': ['match', ['get', 'rodzaj'], 'woda', '#0000ff', '#00aa00'], 'fill-opacity': 0.5 } },
    { id: 'cien', type: 'line', source: 'k', 'source-layer': 'drogi', paint: { 'line-color': '#000', 'line-width': 12, 'line-blur': 2 } },
    { id: 'droga', type: 'line', source: 'k', 'source-layer': 'drogi', filter: ['==', 'klasa', 'glowna'], paint: { 'line-color': '#ff8800', 'line-width': 8 } },
    { id: 'zla', type: 'line', source: 'k', 'source-layer': 'drogi', filter: ['within', {}], paint: {} },
    { id: 'nazwy', type: 'symbol', source: 'k', 'source-layer': 'miejsca', layout: { 'text-field': '{nazwa}', 'text-size': 20, 'text-font': ['Noto Sans Bold'] }, paint: { 'text-color': '#cc0000' } },
  ],
}

test('lista tego, czego nie odtworzono', () => {
  const s = compileStyle(STYLE)
  expect(s.layers.map((l) => l.id)).toEqual(['pola', 'cien', 'droga', 'nazwy'])
  expect(s.notes).toEqual(['Warstwy bez odpowiednika: zdjecie (raster).', 'Właściwości pominięte: line-blur.', 'Wyrażenie „within” nie jest liczone (warstwy: zla).'])
})

/** Kafel MVT: dwie połowy, droga w poprzek i nazwa; współrzędne 0–4096. */
function tile(): Buffer {
  const zig = (n: number) => (n << 1) ^ (n >> 31)
  const path = (pts: number[][], close: boolean) => {
    let [x, y] = [0, 0]
    const out: number[] = []
    pts.forEach(([a, b], i) => {
      if (i === 0) out.push((1 << 3) | 1)
      if (i === 1) out.push(((pts.length - 1) << 3) | 2)
      out.push(zig(a - x), zig(b - y))
      ;[x, y] = [a, b]
    })
    return close ? [...out, 15] : out
  }
  const layer = (name: string, type: number, key: string, list: [string, number[]][]) => (_: unknown, w: PbfWriter) => {
    w.writeVarintField(15, 2)
    w.writeStringField(1, name)
    list.forEach(([, g], i) =>
      w.writeMessage(2, (_: unknown, f: PbfWriter) => {
        f.writePackedVarint(2, [0, i])
        f.writeVarintField(3, type)
        f.writePackedVarint(4, g)
      }, null),
    )
    w.writeStringField(3, key)
    for (const [v] of list) w.writeMessage(4, (_: unknown, f: PbfWriter) => f.writeStringField(1, v), null)
    w.writeVarintField(5, 4096)
  }
  const box = (a: number, b: number) => path([[a, -64], [b, -64], [b, 4160], [a, 4160]], true)
  const w = new PbfWriter()
  w.writeMessage(3, layer('pola', 3, 'rodzaj', [['woda', box(-64, 2048)], ['las', box(2048, 4160)]]), null)
  w.writeMessage(3, layer('drogi', 2, 'klasa', [['glowna', path([[-64, 1024], [4160, 1024]], false)]]), null)
  w.writeMessage(3, layer('miejsca', 1, 'nazwa', [['Próbowo', path([[1024, 3072]], false)]]), null)
  return Buffer.from(w.finish())
}

/** Środek kafla 14/9148/5396 w PL-2000 strefa 7. */
const WM = 20037508.342789244
const SIZE = (2 * WM) / 2 ** 14

test('mapa wygląda jak w stylu, także po wyłączeniu tła i na wydruku', async ({ app, page }) => {
  const asked: string[] = []
  await page.route(/styl\.test/, (r) => {
    const u = new URL(r.request().url())
    asked.push(u.pathname)
    const headers = { 'access-control-allow-origin': '*' }
    if (u.pathname === '/style.json') return r.fulfill({ headers, json: STYLE })
    if (u.pathname === '/kafle.json') return r.fulfill({ headers, json: { tilejson: '3.0.0', tiles: ['https://styl.test/t/{z}/{x}/{y}.pbf'], maxzoom: 14, vector_layers: [{ id: 'pola' }, { id: 'drogi' }, { id: 'miejsca' }] } })
    if (u.pathname.startsWith('/t/')) return r.fulfill({ headers, contentType: 'application/x-protobuf', body: tile() })
    return r.fulfill({ status: 404, headers, body: '' })
  })
  await app.open({}, App.view(7501000, 5788500, 2.5, 2178))
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Z adresu' }).click()
  const d = page.getByRole('dialog')
  await d.getByLabel('Adres usługi').fill('https://styl.test/style.json')
  await d.getByRole('button', { name: 'Sprawdź usługę' }).click()
  await expect(d).toContainText('Czego nie odtworzono (3)')
  await expect(d.getByLabel('Nazwa na liście')).toHaveAttribute('placeholder', 'Próbny')
  await d.getByRole('button', { name: 'Dodaj jako nakładkę' }).click()
  const panel = await app.layers()
  await expect(panel).toContainText(/\d obiekt(y|ów) w widoku/)
  // Kafle najdokładniejszego poziomu z opisu, choć mapa jest bliżej.
  expect(asked.filter((a) => a.startsWith('/t/')).every((a) => a.startsWith('/t/14/'))).toBe(true)

  /** Barwy obrazu, z częstością. */
  const count = (src: string) =>
    page.evaluate(async (src) => {
      const img = new Image()
      img.src = src
      await img.decode()
      const c = document.createElement('canvas')
      ;[c.width, c.height] = [img.width, img.height]
      const g = c.getContext('2d')!
      g.drawImage(img, 0, 0)
      const p = g.getImageData(0, 0, c.width, c.height).data
      const n: Record<string, number> = {}
      for (let i = 0; i < p.length; i += 4) {
        const k = `${p[i]},${p[i + 1]},${p[i + 2]}`
        n[k] = (n[k] ?? 0) + 1
      }
      return n
    }, src)
  const colors = async () => count(`data:image/png;base64,${(await page.locator('.map').screenshot()).toString('base64')}`)
  // Połowa krycia na tle #eeffee; droga bez krycia na czarnej podkładce.
  const near = (all: Record<string, number>, rgb: number[]) =>
    Object.entries(all).reduce((s, [k, v]) => {
      const q = k.split(',').map(Number)
      return s + (rgb.every((x, i) => Math.abs(x - q[i]) <= 2) ? v : 0)
    }, 0)
  await expect.poll(async () => near(await colors(), [119, 127, 246])).toBeGreaterThan(1000)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/styl.png` })
  const all = await colors()
  expect(near(all, [119, 212, 119])).toBeGreaterThan(1000)
  expect(near(all, [255, 136, 0])).toBeGreaterThan(100)
  expect(near(all, [204, 0, 0])).toBeGreaterThan(5)

  // Kliknięcie w powierzchnię pokazuje atrybuty z kafla.
  const [x, y] = await app.at([7501000, 5788500], [7501000, 5788500])
  await page.mouse.click(x + 60, y + 40)
  await expect(page.getByText(/^(woda|las)$/).first()).toBeVisible()
  await expect(page.getByText('warstwa kafla').first()).toBeVisible()
  await page.keyboard.press('Escape')

  await panel.getByRole('button', { name: 'Ustawienia: Próbny' }).click()
  await panel.getByLabel('Tło stylu (zasłania warstwy pod spodem)').uncheck()
  await expect.poll(async () => near(await colors(), [119, 127, 246])).toBe(0)
  await panel.getByLabel('Wygląd ze stylu źródła').uncheck()
  await expect(panel.getByLabel('Tło stylu (zasłania warstwy pod spodem)')).toHaveCount(0)
  await expect.poll(async () => near(await colors(), [255, 136, 0])).toBe(0)
  await panel.getByLabel('Wygląd ze stylu źródła').check()
  await expect.poll(async () => near(await colors(), [255, 136, 0])).toBeGreaterThan(100)

  await panel.getByLabel('Tło stylu (zasłania warstwy pod spodem)').check()

  // Wydruk rysuje mapę osobno, w swojej rozdzielczości.
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Wydruki' }).click()
  const print = page.getByRole('dialog', { name: 'Wydruki' })
  await print.getByRole('button', { name: /^Mapa z legendą/ }).click()
  await print.getByRole('button', { name: 'Zapisz PDF' }).waitFor()
  const sheet = async () => count((await print.locator('.sheet svg image').first().getAttribute('href'))!)
  await expect.poll(async () => near(await sheet(), [255, 136, 0]), { timeout: 20_000 }).toBeGreaterThan(200)
  expect(near(await sheet(), [119, 127, 246])).toBeGreaterThan(1000)
})

test('ArcGIS VectorTileServer: styl z usługi, a inny układ niż Web Mercator to jasna odmowa', async ({ app, page }) => {
  let wkid = 3857
  await page.route(/arc\.test/, (r) => {
    const u = new URL(r.request().url())
    const headers = { 'access-control-allow-origin': '*' }
    if (u.pathname.endsWith('/VectorTileServer') || u.pathname.endsWith('/VectorTileServer/')) return r.fulfill({ headers, json: { name: 'Mapa_gminy', tiles: ['tile/{z}/{y}/{x}.pbf'], defaultStyles: 'resources/styles', tileInfo: { spatialReference: { wkid: 102100, latestWkid: wkid } } } })
    if (u.pathname.endsWith('/resources/styles/root.json')) return r.fulfill({ headers, json: { ...STYLE, sprite: '../sprites/sprite', sources: { k: { type: 'vector', url: '../../' } }, layers: STYLE.layers.filter((l) => l.type !== 'raster') } })
    if (/\/tile\/14\/\d+\/\d+\.pbf$/.test(u.pathname)) return r.fulfill({ headers, body: tile() })
    return r.fulfill({ status: 404, headers, body: '' })
  })
  await app.open({}, App.view(7501000, 5788500, SIZE / 900, 2178))
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Z adresu' }).click()
  const d = page.getByRole('dialog')
  await d.getByLabel('Adres usługi').fill('https://arc.test/arcgis/rest/services/Mapa/VectorTileServer')
  await d.getByRole('button', { name: 'Sprawdź usługę' }).click()
  await d.getByRole('button', { name: 'Dodaj jako nakładkę' }).click()
  await expect(await app.layers()).toContainText(/\d obiekt(y|ów) w widoku/)
  await expect(await app.layers()).toContainText('Mapa_gminy')
  wkid = 2180
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Z adresu' }).click()
  await d.getByLabel('Adres usługi').fill('https://arc.test/arcgis/rest/services/Mapa/VectorTileServer')
  await d.getByLabel('Rodzaj').selectOption('mvt')
  await d.getByRole('button', { name: 'Sprawdź usługę' }).click()
  await expect(d.getByRole('alert')).toContainText('Kafle są w układzie EPSG:2180')
})
