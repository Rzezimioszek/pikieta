// Pełne znaki umowne: każdy kod katalogu ma rysunek, a mapa, przesuwanie opisów, zapis i wydruk biorą go z tego samego miejsca.
import type { Page } from '@playwright/test'
import { kindsOf, starting } from '../src/lib/gml2021/build'
import { settle, sheetFor, sign, signText, type Mark, type Part, type Pt, type SignObject, type TextMark } from '../src/lib/gml2021/signs'
import { App, expect, test } from './app'

const at500 = { m: 0.5, sheet: 500 as const }
const object = (code: string, part: Part, p: Record<string, string> = {}, more: Partial<SignObject> = {}): SignObject => ({ cls: '', code, variant: 0, parts: [part], p, g: {}, label: '', ...more })
const line = (...p: Pt[]): Part => ({ t: 'line', p })
const square = (a: number): Part => ({ t: 'area', r: [[[0, 0], [a, 0], [a, a], [0, a], [0, 0]]] })
const texts = (m: Mark[]) => m.filter((x): x is TextMark => x.k === 'text').map((x) => x.s)
const lines = (m: Mark[]) => m.flatMap((x) => (x.k === 'line' ? x.d : []))

test('każdy rodzaj obiektu z katalogu ma znak dla każdego kształtu', () => {
  let n = 0
  for (const base of ['EGiB', 'GESUT', 'BDOT500'] as const)
    for (const k of kindsOf(base))
      for (const shape of k.code ? k.shapes : []) {
        const part: Part = shape === 'Point' ? { t: 'point', p: [7500800, 5788400] } : shape === 'LineString' ? line([0, 0], [10, 0], [10, 12]) : square(20)
        const p = Object.fromEntries(Object.entries(starting(k)).map(([a, v]) => [a, v[0]?.t ?? '']))
        const marks = sign(object(k.code, part, p), at500)
        expect(marks.length, `${k.code} ${shape}`).toBeGreaterThan(0)
        for (const m of marks) {
          const nums = m.k === 'line' ? [m.w, ...m.d.flat(2)] : m.k === 'area' ? m.r.flat(2) : [m.x, m.y, m.a, m.h]
          expect(nums.every(Number.isFinite), `${k.code} ${shape}: ${JSON.stringify(m).slice(0, 200)}`).toBe(true)
        }
        n++
      }
  expect(n).toBeGreaterThan(300)
})

test('przewody: opis przerywa linię, projektowany jest kreskowany, napowietrzny ma groty zamiast opisu', () => {
  const pipe = line([0, 0], [60, 0])
  const w = sign(object('SUWP', pipe, { typPrzewodu: 'o', srednica: '150', zrodlo: 'A', eksploatacja: 'n' }), at500)
  expect(texts(w)).toEqual(['woA150-niecz.'])
  expect(lines(w)).toHaveLength(2)
  expect(signText(object('SUKP', pipe, { typPrzewodu: 'd', wymiarPoziomy: '800', wymiarPionowy: '1200', zrodlo: 'O' }), 500)).toBe('kd1200/800')
  const planned = sign(object('SUWP', pipe, { srednica: '150' }, { variant: 4 }), at500)
  expect(texts(planned)).toEqual(['proj. w150'])
  expect(planned.find((m) => m.k === 'line')).toMatchObject({ dash: [1.5, 0.5], c: 'rgb(0, 0, 255)' })
  const high = sign(object('SUEP', pipe, { typPrzewodu: 'n' }, { variant: 16 }), at500)
  expect(texts(high)).toEqual([])
  // Linia i groty na 10, 30 i 50 mm od każdego słupa (przęsło 120 mm).
  expect(lines(high)).toHaveLength(1 + 6)
  // Kolektor 2 m ma na mapie 4 mm, więc rysują się obie krawędzie.
  expect(lines(sign(object('SUKP', pipe, { srednica: '2000' }), at500)).map((l) => l[0][1]).sort((a, b) => a - b)).toEqual([-1, 1])
})

test('skale: wykaz widoczności, zmniejszenie znaków i dobór skali', () => {
  expect([400, 750, 1000, 2000, 5000, 9000].map(sheetFor)).toEqual([500, 500, 1000, 2000, 5000, null])
  const tree = object('OTZL', { t: 'point', p: [0, 0] })
  expect(sign(tree, { m: 1, sheet: 1000 }).length).toBeGreaterThan(0)
  expect(sign(tree, { m: 2, sheet: 2000 })).toEqual([])
  const width = (sheet: 500 | 1000) => Math.max(...lines(sign(object('SUWS', { t: 'point', p: [0, 0] }), { m: 1, sheet })).flat().map((p) => p[0]))
  expect(width(500)).toBeCloseTo(1.5)
  expect(width(1000)).toBeCloseTo(1.125)
})

test('skarpa ma kreski od góry, a opisy na siebie nie zachodzą', () => {
  const g = { poczatekGorySkarpy: [[[0, 10] as Pt]], koniecGorySkarpy: [[[40, 10] as Pt]] }
  const s = sign(object('OTRU', { t: 'area', r: [[[0, 0], [40, 0], [40, 10], [0, 10], [0, 0]]] }, {}, { g }), at500)
  const ticks = lines(s).slice(1)
  expect(ticks.length).toBeGreaterThan(5)
  expect(ticks.every(([a]) => a[1] === 10)).toBe(true)
  expect(new Set(ticks.map(([, b]) => Math.round(b[1])))).toEqual(new Set([0, 5]))
  const two = [0, 0.3].flatMap((x) => sign(object('SUWU', { t: 'point', p: [x, 0] }), at500)).filter((m): m is TextMark => m.k === 'text')
  const before = two[1].y
  settle(two.map((mark) => ({ mark, fixed: false })))
  expect(two[1].y).not.toBe(before)
})

const [E, N] = [7500800, 5788400]
const pos = (x: number, y: number) => `${N + y} ${E + x}`
const S = 'srsName="urn:ogc:def:crs:EPSG::2178"'
const obj = (cls: string, id: string, geometry: string, rest = '') =>
  `<g:${cls} gml:id="${id}"><g:idIIP><g:GES_IdentyfikatorIIP><g:lokalnyId>11111111-2222-3333-4444-${id.padStart(12, '0')}</g:lokalnyId><g:przestrzenNazw>PL.PZGiK.1234.GESUT</g:przestrzenNazw><g:wersjaId>2020-01-01T10:00:00</g:wersjaId></g:GES_IdentyfikatorIIP></g:idIIP><g:startObiekt>2020-01-01T10:00:00</g:startObiekt><g:startWersjaObiekt>2020-01-01T10:00:00</g:startWersjaObiekt><g:geometria>${geometry}</g:geometria><g:zrodlo>O</g:zrodlo>${rest}</g:${cls}>`
const lineXml = (a: [number, number], b: [number, number]) => `<gml:LineString ${S}><gml:posList>${pos(...a)} ${pos(...b)}</gml:posList></gml:LineString>`
const FILE = `<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:g="geodezyjnaEwidencjaSieciUzbrojeniaTerenu:1.0"><gml:featureMembers>${[
  obj('GES_PrzewodWodociagowy', 'A1', lineXml([0, 40], [120, 40]), '<g:typPrzewodu>o</g:typPrzewodu><g:srednica>150</g:srednica>'),
  obj('GES_PrzewodGazowy', 'A2', lineXml([0, 0], [120, 0]), '<g:typPrzewodu>n</g:typPrzewodu><g:srednica>63</g:srednica>'),
].join('')}</gml:featureMembers></gml:FeatureCollection>`

/** Ile niebieskich pikseli (wygładzone litery są jaśniejsze) jest na mapie w prostokącie wokół punktu. */
const count = (page: Page, clip: { x: number; y: number; width: number; height: number }) =>
  page.screenshot({ clip }).then((shot) =>
    page.evaluate(
      async (src) => {
        const img = new Image()
        img.src = src
        await img.decode()
        const c = new OffscreenCanvas(img.width, img.height).getContext('2d')!
        c.drawImage(img, 0, 0)
        const d = c.getImageData(0, 0, img.width, img.height).data
        let n = 0
        for (let i = 0; i < d.length; i += 4) if (d[i + 2] - d[i] > 70 && Math.abs(d[i] - d[i + 1]) < 30) n++
        return n
      },
      `data:image/png;base64,${shot.toString('base64')}`,
    ),
  )

test('mapa i wydruk mają te same znaki; przesunięty opis trafia do pliku i daje się cofnąć', async ({ app, page }) => {
  await app.open({}, App.view(E + 60, N + 20, 0.13))
  await page.getByLabel('GML 2021').check()
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'sieci.gml', mimeType: 'application/gml+xml', buffer: Buffer.from(FILE) })
  await expect(page.locator('strong.title')).toHaveText('sieci.gml')
  await app.layerTab('Kartowanie')
  const signs = page.getByRole('region', { name: 'Znaki umowne' })
  await expect(signs.getByLabel('Pełne znaki umowne')).toBeChecked()
  // Skala 1:500: opis przewodu ma 1,5 mm, czyli 0,75 m.
  const box = page.getByPlaceholder(/Działka, adres/)
  await box.fill(App.view(E + 60, N + 20, 0.13))
  await box.press('Enter')
  await page.waitForTimeout(800)
  const px = (x: number, y: number) => app.at([E + 60, N + 20], [E + x, N + y], 0.13)
  const around = async (x: number, y: number, w = 60, h = 14) => {
    const [cx, cy] = await px(x, y)
    return { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), width: w, height: h }
  }
  // Opis stoi w środku przewodu, powyżej i poniżej osi linii są litery.
  const label = { x: 60, y: 40 }
  await expect.poll(async () => count(page, await around(label.x, label.y))).toBeGreaterThan(60)
  await page.screenshot({ path: '../target/umowne.png' })
  await expect.poll(async () => count(page, await around(label.x, label.y + 6))).toBe(0)

  await signs.getByRole('button', { name: 'Przesuń opisy' }).click()
  const [from, to] = [await px(label.x, label.y), await px(label.x, label.y + 6)]
  await page.mouse.move(from[0], from[1])
  await page.mouse.down()
  await page.mouse.move(to[0], to[1], { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => count(page, await around(label.x, label.y + 6))).toBeGreaterThan(60)
  const changes = page.getByRole('region', { name: 'Zmiany do przekazania' })
  const text = async () => (await app.save(() => changes.getByRole('button', { name: 'Cały plik z historią' }).click())).bytes.toString()
  await expect(changes.getByText('Dodane')).toBeVisible()
  const saved = await text()
  expect(saved).toContain('<g:kodObiektu>SUWP</g:kodObiektu>')
  expect(saved).toContain('<g:obiektPrzedstawiany xlink:href="A1"/>')
  const [n, e] = saved.match(/<g:Etykieta><g:geometria>.*?<gml:pos>([\d.]+) ([\d.]+)</s)!.slice(1).map(Number)
  expect(Math.hypot(e - E - 60, n - N - 46)).toBeLessThan(0.5)
  expect(saved).toContain('<g:justyfikacja>5</g:justyfikacja>')

  // Obrót o 90 stopni: treść pliku się nie mnoży, zmienia się kąt.
  await signs.getByRole('button', { name: 'Obróć opisy' }).click()
  await page.mouse.move(to[0], to[1])
  await page.mouse.down()
  await page.mouse.move(to[0], to[1] - 60, { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => (await text()).match(/<g:katObrotu>([\d.]+)</g)).toEqual(['<g:katObrotu>1.570796<'])
  await page.keyboard.press('Escape')
  await page.locator('.map').focus()
  for (let i = 0; i < 2; i++) await page.keyboard.press('Control+z')
  await expect.poll(async () => count(page, await around(label.x, label.y + 6))).toBe(0)
  await expect.poll(async () => count(page, await around(label.x, label.y))).toBeGreaterThan(60)

  // Wszystkie opisy naraz.
  await signs.getByRole('button', { name: 'Zapisz opisy w pliku' }).click()
  await app.toast('Opisy zapisane w pliku dla obiektów: 2.')
  expect((await text()).match(/<g:Etykieta>/g)!.length).toBeGreaterThanOrEqual(2)

  // Wydruk: na arkuszu 1:500 opis jest w tym samym miejscu.
  await app.tab('Mapa')
  await page.locator('#ribbon-panel').getByRole('button', { name: 'Wydruki' }).click()
  const print = page.getByRole('dialog', { name: 'Wydruki' })
  await print.getByRole('button', { name: /^Mapa z legendą/ }).click()
  await print.getByRole('button', { name: 'Zapisz PDF' }).waitFor()
  const blue = () =>
    print.locator('.sheet svg image').first().evaluate(async (el) => {
      const img = new Image()
      img.src = el.getAttribute('href')!
      await img.decode()
      const c = new OffscreenCanvas(img.width, img.height).getContext('2d')!
      c.drawImage(img, 0, 0)
      const d = c.getImageData(0, 0, img.width, img.height).data
      let [top, end] = [Infinity, -Infinity]
      for (let i = 0; i < d.length; i += 4)
        if (d[i + 2] - d[i] > 110 && Math.abs(d[i] - d[i + 1]) < 30) {
          const y = Math.floor(i / 4 / img.width)
          ;[top, end] = [Math.min(top, y), Math.max(end, y)]
        }
      // Milimetry na arkuszu: obraz ma 96 pikseli na cal razy zagęszczenie.
      return ((end - top + 1) / img.height) * Number(el.getAttribute('height'))
    })
  // Opis ma 1,5 mm wysokości; drugi napis pod spodem albo zła skala daje więcej. Piksel podglądu to około 0,2 mm.
  await expect.poll(blue, { timeout: 20_000 }).toBeGreaterThan(1.2)
  await page.waitForTimeout(1500)
  expect(await blue()).toBeLessThan(2)
  await page.screenshot({ path: '../target/umowne-druk.png' })

  await page.keyboard.press('Escape')
})

test('przewód nie znika w skali, której rozporządzenie dla niego nie przewiduje', async ({ app, page }) => {
  await app.open({}, App.view(E + 60, N + 20, 1.3))
  await page.getByLabel('GML 2021').check()
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'sieci.gml', mimeType: 'application/gml+xml', buffer: Buffer.from(FILE) })
  await expect(page.locator('strong.title')).toHaveText('sieci.gml')
  // Mapa przybliża się do wczytanej warstwy.
  await page.waitForTimeout(1500)
  const box = page.getByPlaceholder(/Działka, adres/)
  const around = async (res: number) => {
    await box.fill(App.view(E + 60, N + 20, res))
    await box.press('Enter')
    await page.waitForTimeout(1500)
    const [x, y] = await app.at([E + 60, N + 20], [E + 60, N + 40], res)
    return count(page, { x: Math.round(x - 30), y: Math.round(y - 6), width: 60, height: 12 })
  }
  // 1:1000, 1:2000 i 1:5000.
  for (const res of [0.26, 0.53, 1.3]) expect(await around(res), String(res)).toBeGreaterThan(40)
})
