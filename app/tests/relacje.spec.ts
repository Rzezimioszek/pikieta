// Relacje obiektów GML 2021: podział z przepięciem odwołań, powiązania z położenia, ostrzeżenie przy usuwaniu.
import { App, expect, test } from './app'

const NS = 'PL.PZGiK.1234.EGiB'
const uuid = (n: number) => `11111111-2222-3333-4444-${String(n).padStart(12, '0')}`
const head = (n: number) =>
  `<e:idIIP><e:EGB_IdentyfikatorIIP><e:lokalnyId>${uuid(n)}</e:lokalnyId><e:przestrzenNazw>${NS}</e:przestrzenNazw><e:wersjaId>2020-01-01T10:00:00</e:wersjaId></e:EGB_IdentyfikatorIIP></e:idIIP><e:startObiekt>2020-01-01T10:00:00</e:startObiekt><e:startWersjaObiekt>2020-01-01T10:00:00</e:startWersjaObiekt>`
const ring = (p: [number, number][]) =>
  `<gml:Polygon srsName="urn:ogc:def:crs:EPSG::2178"><gml:exterior><gml:LinearRing><gml:posList>${[...p, p[0]].map(([x, y]) => `${5788400 + y} ${7500800 + x}`).join(' ')}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>`
const point = (n: number, x: number, y: number) =>
  `<e:EGB_PunktGraniczny gml:id="P${n}">${head(n)}<e:geometria><gml:Point srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>${5788400 + y} ${7500800 + x}</gml:pos></gml:Point></e:geometria><e:idPunktu>${n}</e:idPunktu></e:EGB_PunktGraniczny>`
const parcel = (n: number, x0: number, x1: number, refs: string) =>
  `<e:EGB_DzialkaEwidencyjna gml:id="D${n}">${head(n)}<e:idDzialki>123401_1.0001.${n}</e:idDzialki><e:geometria>${ring([[x0, 0], [x1, 0], [x1, 40], [x0, 40]])}</e:geometria>${refs}</e:EGB_DzialkaEwidencyjna>`
const refs = (...l: number[]) => l.map((n) => `<e:punktGranicyDzialki xlink:href="#P${n}"/>`).join('')
const FILE = `<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:e="ewidencjaGruntowIBudynkow:1.0"><gml:featureMembers>${[
  point(1, 0, 0),
  point(2, 40, 0),
  point(3, 40, 40),
  point(4, 0, 40),
  parcel(11, 0, 40, refs(1, 2, 3, 4)),
  // Sąsiad wzdłuż górnej granicy: dostanie wierzchołek w miejscu podziału.
  `<e:EGB_DzialkaEwidencyjna gml:id="D12">${head(12)}<e:idDzialki>123401_1.0001.12</e:idDzialki><e:geometria>${ring([[0, 40], [40, 40], [40, 60], [0, 60]])}</e:geometria></e:EGB_DzialkaEwidencyjna>`,
  `<e:EGB_Budynek gml:id="B21">${head(21)}<e:geometria>${ring([[28, 10], [36, 10], [36, 20], [28, 20]])}</e:geometria><e:dzialkaZabudowana xlink:href="urn:pzgik:id:${NS}:${uuid(11)}"/></e:EGB_Budynek>`,
].join('')}</gml:featureMembers></gml:FeatureCollection>`

test('podział działki: nowe obiekty, punkty i budynek przy właściwej części, zamknięty pierwotny', async ({ app, page }) => {
  await app.open({}, App.view(7500820, 5788430, 0.25))
  await page.getByLabel('GML 2021').check()
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles({ name: 'dzialki.gml', mimeType: 'application/gml+xml', buffer: Buffer.from(FILE) })
  await expect(page.locator('strong.title')).toHaveText('dzialki.gml')
  const row = (id: string) => page.getByRole('row').filter({ has: page.getByRole('cell', { name: id, exact: true }) })
  const pick = async (id: string, cls?: string) => {
    if (cls) await page.getByRole('combobox', { name: 'Klasa obiektów' }).selectOption(cls)
    await row(id).getByRole('cell').first().click()
  }
  // Działka z budynkiem: pytanie przed usunięciem; odmowa niczego nie zmienia.
  await pick('D11', 'EGB_DzialkaEwidencyjna')
  let asked = ''
  page.once('dialog', (d) => ((asked = d.message()), void d.dismiss()))
  await page.getByRole('button', { name: /^Usuń zaznaczone obiekty/ }).click()
  await expect.poll(() => asked).toContain('wskazują inne (1)')
  await expect(row('D11')).toBeVisible()

  await app.tab('Edycja')
  await page.getByRole('button', { name: 'Podziel', exact: true }).click()
  await expect(page.getByText('Narysuj linię podziału').first()).toBeVisible()
  // Mapa jest przybliżona do warstwy: skalę bierzemy z położenia kursora.
  const map = (await page.locator('.map').boundingBox())!
  const where = async (x: number, y: number) => {
    await page.mouse.move(x, y)
    const t = (await page.locator('.coordbar').innerText()).replace(/\s/g, ' ')
    const m = t.match(/X ([\d ]+[.,]\d+) +Y ([\d ]+[.,]\d+)/)!
    return m.slice(1).map((v) => Number(v.replace(/ /g, '').replace(',', '.')))
  }
  const [c, d] = [[map.x + map.width / 2, map.y + map.height / 2], [map.x + map.width / 2 + 100, map.y + map.height / 2 + 100]]
  const [a, b] = [await where(c[0], c[1]), await where(d[0], d[1])]
  const at = (x: number, y: number): [number, number] => [c[0] + ((7500800 + x - a[1]) / (b[1] - a[1])) * 100, c[1] + ((5788400 + y - a[0]) / (b[0] - a[0])) * 100]
  await page.mouse.click(...at(24.3, -1))
  await page.mouse.move(...at(23, 20), { steps: 3 })
  await page.mouse.click(...at(22.1, 44))
  await page.keyboard.press('Enter')
  await expect(page.getByText(/Podzielono na 2 obiekty/)).toBeVisible()
  await page.screenshot({ path: '../target/podzial.png' })

  await app.layerTab('Kartowanie')
  const changes = page.getByRole('region', { name: 'Zmiany do przekazania' })
  await expect(changes.getByText('Dodane')).toBeVisible()
  await expect(changes.getByRole('group', { name: 'Puste odwołania' })).toHaveCount(0)
  const save = async () => (await app.save(() => changes.getByRole('button', { name: 'Cały plik z historią' }).click())).bytes.toString()
  const text = await save()
  const objects = (cls: string) => text.match(new RegExp(`<e:${cls} .*?</e:${cls}>`, 'gs'))!
  const f = (x: string, n: string) => x.match(new RegExp(`<e:${n}>([^<]*)<`))?.[1]
  const parcels = objects('EGB_DzialkaEwidencyjna')
  const old = parcels.find((x) => x.includes('gml:id="D11"'))!
  const parts = parcels.filter((x) => x.includes('123401_1.0001.11<') && x !== old)
  expect(parts).toHaveLength(2)
  for (const p of parts) {
    expect(f(p, 'startObiekt')).toBe(f(old, 'koniecObiekt'))
    expect(f(p, 'lokalnyId')).not.toBe(uuid(11))
  }
  const points = parts.map((p) => [...p.matchAll(/href="#P(\d)"/g)].map((m) => m[1]).join('')).sort()
  expect(points).toEqual(['14', '23'])
  const right = parts.find((p) => p.includes('#P2'))!
  const building = objects('EGB_Budynek').find((x) => x.includes('gml:id="B21"'))!
  expect(building).toContain(`urn:pzgik:id:${NS}:${f(right, 'lokalnyId')}`)
  expect(building).not.toContain(uuid(11))
  // Górny sąsiad ma wierzchołek w miejscu podziału, więc na granicy nie ma szczeliny.
  const top = parcels.find((x) => x.includes('gml:id="D12"'))!
  const ends = (x: string) => {
    const v = x.match(/<gml:posList[^>]*>([^<]*)</)![1].trim().split(/\s+/).map(Number)
    return v.flatMap((n, i) => (i % 2 ? [] : [`${n} ${v[i + 1]}`]))
  }
  const fresh = ends(top).filter((p) => p.startsWith('5788440 ') && !/7500(800|840)$/.test(p))
  expect(fresh).toHaveLength(1)
  for (const p of parts) expect(ends(p)).toContain(fresh[0])

  // Cały podział to jeden krok cofania.
  await page.getByRole('button', { name: 'Cofnij', exact: true }).click()
  await expect(changes).toContainText('nie zmieniono żadnego obiektu')
})
