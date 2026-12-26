// Narzędzia CAD w warstwie do rysowania: linia, łuk przez trzy punkty, okrąg, rozbijanie i łączenie.
import { App, expect, test } from './app'
import { arc3, arrayAlong, circle, explode, extend, filletCorner, filletLines, join, nearest, offset, offsetPolygon, placed, sideOf, trim, type Edge, type Pt } from '../src/lib/cad'

const [E, N] = [637240, 486760]
const VIEW = App.view(E, N, 0.5, 2180)

test('geometria: łuk przez trzy punkty, okrąg, rozbicie i łączenie', () => {
  // Półokrąg o promieniu 10 wokół (0, 0) przez (0, 10).
  const a = arc3([-10, 0], [0, 10], [10, 0])
  expect(a[0]).toEqual([-10, 0])
  expect(a[a.length - 1]).toEqual([10, 0])
  for (const p of a) expect(Math.hypot(p[0], p[1])).toBeCloseTo(10, 6)
  expect(Math.max(...a.map((p) => p[1]))).toBeCloseTo(10, 1)
  // Ten sam początek i koniec przez dół: łuk po drugiej stronie.
  expect(Math.min(...arc3([-10, 0], [0, -10], [10, 0]).map((p) => p[1]))).toBeCloseTo(-10, 1)
  expect(arc3([0, 0], [1, 1], [2, 2])).toEqual([[0, 0], [2, 2]])
  const c = circle([5, 5], 2)
  expect(c[0]).toEqual(c[c.length - 1])
  expect(explode({ type: 'LineString', coordinates: [[0, 0], [1, 0], [1, 1]] })).toHaveLength(2)
  expect(explode({ type: 'LineString', coordinates: [[0, 0], [1, 0]] })).toBeNull()
  expect(explode({ type: 'MultiPolygon', coordinates: [[[[0, 0]]], [[[1, 1]]]] })).toHaveLength(2)
  // Odwrócone i w innej kolejności: jeden ciąg bez powtórzonych wierzchołków.
  const j = join([[[2, 0], [3, 0]], [[1, 0], [0, 0]], [[1, 0], [2, 0]]])!
  expect(j[0][0] < j[3][0] ? j : [...j].reverse()).toEqual([[0, 0], [1, 0], [2, 0], [3, 0]])
  expect(join([[[0, 0], [1, 0]], [[5, 5], [6, 6]]])).toBeNull()
})

const round = (l: Pt[]) => l.map((p) => p.map((v) => Math.round(v * 1000) / 1000 + 0))

test('geometria: odsunięcie linii i wieloboku', () => {
  expect(round(offset([[0, 0], [10, 0], [10, 10]], 1)[0])).toEqual([[0, 1], [9, 1], [9, 10]])
  expect(round(offset([[0, 0], [10, 0], [10, 10]], -1)[0])).toEqual([[0, -1], [11, -1], [11, 10]])
  // Wąskie wcięcie znika, gdy odsunięcie jest większe od jego połowy; nic nie jest bliżej niż odsunięcie.
  const notch: Pt[] = [[0, 0], [10, 0], [10, -5], [12, -5], [12, 0], [22, 0]]
  const above = offset(notch, 3)
  expect(above).toHaveLength(1)
  for (const p of above[0]) expect(nearest(notch, p).d).toBeGreaterThan(3 - 1e-4)
  // Łuk zagęszczony: dalej łuk, o promieniu większym o odsunięcie.
  const arc = arc3([-10, 0], [0, 10], [10, 0])
  const out = offset(arc, 2)
  expect(out).toHaveLength(1)
  for (const p of out[0]) expect(Math.abs(Math.hypot(p[0], p[1]) - 12)).toBeLessThan(0.02)
  expect(Math.max(...offset(arc, -2)[0].map((p) => Math.hypot(p[0], p[1])))).toBeLessThan(8.02)
  // Kwadrat z otworem, oba kierunki obiegu; za duże odsunięcie do środka nie daje nic.
  const size = (r: Pt[]) => Math.max(...r.map((p) => p[0])) - Math.min(...r.map((p) => p[0]))
  const sq = (a: number, b: number): Pt[] => [[a, a], [b, a], [b, b], [a, b], [a, a]]
  for (const shell of [sq(0, 20), [...sq(0, 20)].reverse()]) {
    const [p] = offsetPolygon([shell, sq(8, 12)], 1)
    expect([size(p[0]), size(p[1])].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([22, 2])
    expect(size(offsetPolygon([shell], -2)[0][0])).toBeCloseTo(16, 6)
    expect(offsetPolygon([shell], -11)).toEqual([])
  }
  // Klepsydra zwężona do środka rozpada się na dwa wieloboki.
  const waist: Pt[] = [[0, 0], [10, 0], [10, 10], [6, 10], [6, 12], [10, 12], [10, 22], [0, 22], [0, 12], [4, 12], [4, 10], [0, 10], [0, 0]]
  expect(offsetPolygon([waist], -2)).toHaveLength(2)
  expect([sideOf([[0, 0], [10, 0]], [5, 3]), sideOf([[0, 0], [10, 0]], [5, -3])]).toEqual([1, -1])
  // Wysokości wierzchołków zostają.
  expect(offset([[0, 0, 5], [10, 0, 7]], 1)[0].map((p) => p[2])).toEqual([5, 7])
})

test('geometria: przycięcie, wydłużenie i zaokrąglenie', () => {
  const v = (x: number): Edge => [[x, -5], [x, 5]]
  const l: Pt[] = [[0, 0, 0], [10, 0, 10]]
  // Środek między dwiema krawędziami, koniec za krawędzią, brak krawędzi.
  expect(trim(l, [5, 0], [v(3), v(7)])).toEqual([[[0, 0, 0], [3, 0, 3]], [[7, 0, 7], [10, 0, 10]]])
  expect(trim(l, [9, 0], [v(3), v(7)])).toEqual([[[0, 0, 0], [7, 0, 7]]])
  expect(trim(l, [5, 0], [v(20)])).toBeNull()
  // Styk końcem to nie cięcie.
  expect(trim(l, [5, 0], [v(0), v(10)])).toBeNull()
  // Zamknięta linia: znika górna połowa.
  const ring = trim(circle([0, 0], 5), [0, 5], [[[-10, 0.1], [10, 0.1]]])!
  expect(ring).toHaveLength(1)
  expect(Math.max(...ring[0].map((p) => p[1]))).toBeCloseTo(0.1, 6)
  expect(extend(l, [9, 0], [v(15), v(12), v(-4)])).toEqual([[0, 0, 0], [12, 0, 12]])
  expect(extend(l, [1, 0], [v(15), v(12), v(-4)])).toEqual([[-4, 0, -4], [10, 0, 10]])
  expect(extend(l, [9, 0], [v(5)])).toBeNull()

  const corner: Pt[] = [[0, 0], [10, 0], [10, 10]]
  const f = filletCorner(corner, 1, 2)!
  expect(round([f[1], f[f.length - 2]])).toEqual([[8, 0], [10, 2]])
  for (const p of f.slice(1, -1)) expect(Math.hypot(p[0] - 8, p[1] - 2)).toBeCloseTo(2, 6)
  expect(filletCorner(corner, 1, 11)).toBeNull()
  // Pierwszy wierzchołek pierścienia: wynik dalej zamknięty.
  const sq = filletCorner([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], 0, 1)!
  expect(sq[0]).toEqual(sq[sq.length - 1])
  expect(sq.some((p) => Math.hypot(p[0], p[1]) < 0.4)).toBe(false)
  // Dwie linie: jedna przycięta, druga wydłużona, między nimi łuk; promień 0 daje ostry narożnik.
  const [a, b]: Pt[][] = [[[0, 0], [15, 0]], [[10, 3], [10, 10]]]
  const j = filletLines(a, [2, 0], b, [10, 8], 1)
  if (typeof j === 'string') throw new Error(j)
  expect(round([...j.a, ...j.b])).toEqual([[0, 0], [9, 0], [10, 1], [10, 10]])
  expect(j.arc!.length).toBeGreaterThan(5)
  const sharp = filletLines(a, [2, 0], b, [10, 8], 0)
  expect(typeof sharp !== 'string' && [sharp.a, sharp.b, sharp.arc]).toEqual([[[0, 0], [10, 0]], [[10, 0], [10, 10]], null])
  expect(filletLines(a, [2, 0], [[0, 5], [10, 5]], [1, 5], 1)).toBe('parallel')
})

test('geometria: ścięcie narożnika i szyk wzdłuż linii', () => {
  const round = (l: Pt[]) => l.map((p) => p.map((v) => Math.round(v * 1000) / 1000 + 0))
  expect(round(filletCorner([[0, 0], [10, 0], [10, 10]], 1, 2, true)!)).toEqual([[0, 0], [8, 0], [10, 2], [10, 10]])
  expect(filletCorner([[0, 0], [10, 0], [10, 10]], 1, 11, true)).toBeNull()
  const two = filletLines([[0, 0], [6, 0]], [2, 0], [[10, 4], [10, 10]], [10, 8], 1, true)
  expect(typeof two !== 'string' && round([...two.a, ...two.arc!, ...two.b])).toEqual([[0, 0], [9, 0], [9, 0], [10, 1], [10, 1], [10, 10]])
  // Załamana linia o długości 20: na linii co 5 m od początku, kierunek zgodny z odcinkiem.
  const path = [[0, 0], [10, 0], [10, 10]]
  const on = arrayAlong(path, [50, 50], [1, 0], 5, false, true)
  expect(round(on.map((x) => x.to))).toEqual([[0, 0], [5, 0], [10, 0], [10, 5], [10, 10]])
  expect(on[4].turn).toBeCloseTo(Math.PI / 2)
  // Od drugiego końca, gdy tam kliknięto.
  expect(round([arrayAlong(path, [50, 50], [10, 9], 6, false, false)[0].to])).toEqual([[10, 10]])
  // Obok linii: 2 m w bok od miejsca na 5. metrze, bez miejsca samego pierwowzoru.
  const by = arrayAlong(path, [5, 2], [0, 0], 5, true, true)
  expect(round(by.map((x) => x.to))).toEqual([[0, 2], [10, 2], [8, 5], [8, 10]])
  // Obiekt obraca się razem z linią, wysokość zostaje.
  expect(round((placed({ type: 'LineString', coordinates: [[4, 2, 7], [6, 2, 7]] }, by[2]) as { coordinates: Pt[] }).coordinates)).toEqual([[8, 4, 7], [8, 6, 7]])
  // Zamknięty pierścień: pierwsza i ostatnia kopia nie nakładają się.
  expect(arrayAlong([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [5, 5], [0, 0], 10, false, false)).toHaveLength(4)
  expect(arrayAlong(path, [0, 0], [0, 0], 0, false, false)).toEqual([])
})

test('ścięcie, domknięcie luki i szyk na mapie', async ({ app, page }) => {
  const f = (id: string, ...c: number[][]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: c.map(([x, y]) => [E + x, N + y]) } })
  const fc = {
    type: 'FeatureCollection',
    crs: { type: 'name', properties: { name: 'EPSG:2180' } },
    features: [f('kat', [-60, 0], [-20, 0], [-20, 40]), f('lewa', [0, -40], [30, -40]), f('prawa', [36, -40], [70, -40]), f('slup', [0, 20], [0, 22])],
  }
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'osie.geojson', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fc)) })
  const count = async () => (await app.classes()).osie ?? 0
  expect(await count()).toBe(4)
  const box = page.getByPlaceholder(/Działka, adres/)
  await box.fill(App.view(E, N, 0.5, 2180))
  await box.press('Enter')
  await page.waitForTimeout(700)
  const click = async (x: number, y: number) => {
    await page.mouse.click(...(await app.at([E, N], [E + x, N + y], 0.5)))
    await page.waitForTimeout(500)
  }
  const shapes = async () => {
    await app.layerTab('Warstwa')
    const { bytes } = await app.save(() => page.getByLabel('Zapisz jako').selectOption('csv'))
    const rows = bytes.toString().split(/\r?\n/).filter((r) => r.includes('LINESTRING'))
    const r1 = (v: number) => Math.round(v * 10) / 10 + 0
    return (id: string) => rows.filter((r) => r.includes(id)).map((r) => [...r.matchAll(/([\d.]+) ([\d.]+)/g)].map((m) => [r1(+m[1] - E), r1(+m[2] - N)]))
  }
  await click(0, 21)
  await app.layerTab('Obiekt')
  await app.tab('Edycja')
  const bar = page.getByRole('toolbar', { name: 'Narzędzia edycji' })
  await bar.getByRole('button', { name: 'Szyk', exact: true }).click()
  await bar.getByLabel('Odstęp [m]').fill('12')
  await click(10, -40)
  await expect.poll(count).toBe(7)
  await bar.getByRole('button', { name: 'Domknij lukę' }).click()
  await click(33, -40)
  await bar.getByRole('button', { name: 'Zetnij' }).click()
  await bar.getByLabel('Ścięcie [m]').fill('10')
  await click(-20, 0)
  if (process.env.ZRZUT) await page.screenshot({ path: `${process.env.ZRZUT}/cad3.png` })
  const of = await shapes()
  expect(of('slup')).toHaveLength(4)
  expect(of('slup')[2]).toEqual([[12, -41], [12, -39]])
  expect([of('lewa')[0], of('prawa')[0]].map((l) => l.length).sort()).toEqual([2, 3])
  expect(of('kat')[0]).toEqual([[-60, 0], [-30, 0], [-20, 10], [-20, 40]])
  // Szyk to jeden krok cofania.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z')
  await expect.poll(count).toBe(4)
})

test('rysowanie łuku, linii i polilinii, rozbicie polilinii i połączenie z powrotem', async ({ app, page }) => {
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  const panel = await app.layers()
  await panel.getByRole('button', { name: 'Utwórz plik' }).click()
  const d = page.getByRole('dialog')
  await d.getByRole('textbox', { name: 'Nazwa', exact: true }).fill('Szkic')
  await d.getByLabel('Geometria').selectOption({ label: 'linie' })
  await d.getByLabel('Format zapisu').selectOption('geojson')
  await d.getByRole('button', { name: 'Utwórz i rysuj' }).click()
  await expect(page.getByRole('toolbar', { name: 'Rysowanie obiektu' })).toBeVisible()
  const bar = page.getByRole('toolbar', { name: 'Narzędzia edycji' })
  await expect(bar).toBeVisible()
  const click = async (e: number, n: number, twice = false) => {
    const [x, y] = await app.at([E, N], [e, n], 0.5)
    await (twice ? page.mouse.dblclick(x, y) : page.mouse.click(x, y))
    await page.waitForTimeout(300)
  }
  const count = async () => (await app.classes()).Szkic ?? 0

  // Łuk: trzy kliknięcia, kończy się sam.
  await bar.getByRole('button', { name: 'Łuk', exact: true }).click()
  await click(E - 20, N)
  await click(E, N + 20)
  await click(E + 20, N)
  await expect.poll(count).toBe(1)
  // Linia: dwa kliknięcia.
  await bar.getByRole('button', { name: 'Linia', exact: true }).click()
  await click(E - 20, N - 30)
  await click(E + 20, N - 30)
  await expect.poll(count).toBe(2)
  // Polilinia z trzech odcinków.
  await bar.getByRole('button', { name: 'Polilinia', exact: true }).click()
  await click(E - 30, N - 50)
  await click(E - 10, N - 50)
  await click(E + 10, N - 50)
  await click(E + 30, N - 50, true)
  await expect.poll(count).toBe(3)
  await page.keyboard.press('Escape')

  const saved = async () => JSON.parse((await app.save(() => page.getByRole('button', { name: 'Zapisz GEOJSON' }).click())).bytes.toString()).features as { geometry: { coordinates: number[][] } }[]
  await app.layerTab('Warstwa')
  const f = await saved()
  expect(f[0].geometry.coordinates.length).toBeGreaterThan(10)
  expect(f[1].geometry.coordinates).toHaveLength(2)

  // Rozbicie polilinii (zaznaczonej w tabeli) na trzy odcinki, potem połączenie ich z powrotem.
  const rows = page.locator('.tframe tbody tr:not(.spacer)')
  await rows.nth(2).locator('td').nth(1).click()
  await app.layerTab('Obiekt')
  await page.getByRole('button', { name: 'Rozbij' }).click()
  await expect.poll(count).toBe(5)
  await rows.nth(2).locator('td').nth(1).click()
  await rows.nth(3).locator('td').nth(1).click({ modifiers: ['Control'] })
  await rows.nth(4).locator('td').nth(1).click({ modifiers: ['Control'] })
  await app.layerTab('Obiekt')
  await page.getByRole('button', { name: 'Połącz' }).click()
  await expect.poll(count).toBe(3)
  await app.layerTab('Warstwa')
  const g = await saved()
  expect(g.map((x) => x.geometry.coordinates.length).sort((a, b) => a - b)).toEqual([2, 4, expect.any(Number)].sort())
})

test('odsunięcie, przycięcie, wydłużenie i zaokrąglenie na mapie; wielobok w warstwie linii', async ({ app, page }) => {
  const f = (id: string, ...c: number[][]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'LineString', coordinates: c.map(([x, y]) => [E + x, N + y]) } })
  const fc = {
    type: 'FeatureCollection',
    crs: { type: 'name', properties: { name: 'EPSG:2180' } },
    features: [f('pozioma', [-60, 0], [40, 0]), f('pionowa', [0, -30], [0, 30]), f('prawa', [60, -30], [60, 30]), f('luzna', [-60, -50], [-20, -50])],
  }
  await app.open({ crs: 'EPSG:2180' }, VIEW)
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'osie.geojson', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fc)) })
  const count = async () => (await app.classes()).osie ?? 0
  expect(await count()).toBe(4)
  const box = page.getByPlaceholder(/Działka, adres/)
  await box.fill(App.view(E, N, 0.5, 2180))
  await box.press('Enter')
  await page.waitForTimeout(700)
  const click = async (x: number, y: number) => {
    const p = await app.at([E, N], [E + x, N + y], 0.5)
    await page.mouse.click(...p)
    await page.waitForTimeout(500)
  }
  /** Współrzędne obiektów o danym atrybucie, względem środka mapy. */
  const shapes = async (id: string) => {
    await app.layerTab('Warstwa')
    const { bytes } = await app.save(() => page.getByLabel('Zapisz jako').selectOption('csv'))
    const rows = bytes.toString().split(/\r?\n/).filter((r) => /LINESTRING|POLYGON/.test(r))
    const mine = rows.filter((r) => (id ? r.includes(id) : !/pozioma|pionowa|prawa|luzna/.test(r)))
    return mine.map((r) => [...r.matchAll(/([\d.]+) ([\d.]+)/g)].map((m) => [Math.round((+m[1] - E) * 100) / 100 + 0, Math.round((+m[2] - N) * 100) / 100 + 0]))
  }
  await page.getByRole('button', { name: 'Rysuj obiekty' }).click()
  const bar = page.getByRole('toolbar', { name: 'Narzędzia edycji' })
  const line = page.getByRole('toolbar', { name: 'Rysowanie obiektu' })
  const tool = (name: string) => bar.getByRole('button', { name, exact: true }).click()

  // Część poziomej na prawo od pionowej znika; potem wydłużona sięga prawej linii.
  await tool('Przytnij')
  await click(20, 0)
  expect(await shapes('pozioma')).toEqual([[[-60, 0], [0, 0]]])
  await page.keyboard.press('Control+z')
  await expect.poll(() => shapes('pozioma')).toEqual([[[-60, 0], [40, 0]]])
  await tool('Wydłuż')
  await click(30, 0)
  expect(await shapes('pozioma')).toEqual([[[-60, 0], [60, 0]]])

  // Odsunięcie luźnej linii o 8 m w obie strony; atrybuty przechodzą na kopie.
  await tool('Odsuń')
  await bar.getByLabel('Odległość [m]').fill('8')
  await click(-40, -50)
  await click(-40, -42)
  await click(-40, -60)
  expect((await shapes('luzna')).map((l) => l[0][1]).sort((a, b) => a - b)).toEqual([-58, -50, -42])

  // Narożnik z dwóch linii, promień 5: pozioma zostaje z lewej, pionowa u góry, między nimi łuk.
  await tool('Zaokrąglij')
  await bar.getByLabel('Promień [m]').fill('5')
  await click(-30, 0)
  await click(0, 20)
  expect((await shapes('pozioma'))[0]).toEqual([[-60, 0], [-5, 0]])
  expect(await shapes('pionowa')).toEqual([[[0, 5], [0, 30]]])
  expect(await count()).toBe(7)
  // Całe zaokrąglenie cofa się jednym krokiem.
  await page.keyboard.press('Control+z')
  await expect.poll(count).toBe(6)
  expect(await shapes('pionowa')).toEqual([[[0, -30], [0, 30]]])

  // Wielobok i prostokąt w tej samej warstwie.
  await tool('Prostokąt')
  await click(20, 40)
  await click(50, 50)
  await expect.poll(count).toBe(7)
  await tool('Wielobok')
  await click(-50, 30)
  await click(-20, 30)
  await click(-20, 50)
  await line.getByRole('button', { name: 'Zakończ obiekt' }).click()
  await expect.poll(count).toBe(8)
  const made = await shapes('')
  expect(made.map((r) => r.length)).toEqual([5, 4])
  // Zaokrąglenie narożnika prostokąta jednym kliknięciem.
  await tool('Zaokrąglij')
  await bar.getByLabel('Promień [m]').fill('4')
  await click(20, 40)
  expect((await shapes(''))[0].length).toBeGreaterThan(8)
  await page.screenshot({ path: 'test-results/cad.png' })
  await page.keyboard.press('Escape')
  await expect(line).toHaveCount(0)
  // Karta zostaje, dopóki jest otwarta warstwa do edycji.
  await expect(bar).toBeVisible()
})
