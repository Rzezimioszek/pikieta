// Kartowanie według standardu z 2021 r.: obiekt każdej klasy przechodzi kontrolę, rysowanie, kody punktów i formularz.
import { writeFileSync } from 'node:fs'
import { App, expect, test } from './app'
import { findKinds, fromCodes, gmlId, kindsOf, lacking, objectXml, starting, type Identity, type Item, type Values, allowed } from '../src/lib/gml2021/build'
import { fieldsOf, STANDARD, type BaseName } from '../src/lib/gml2021/standard'

const BASES = Object.keys(STANDARD) as BaseName[]
const GEOMETRY: Record<string, string> = {
  P: '<gml:Point gml:id="ID" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>5788400.00 7500800.00</gml:pos></gml:Point>',
  L: '<gml:LineString gml:id="ID" srsName="urn:ogc:def:crs:EPSG::2178"><gml:posList>5788400.00 7500800.00 5788410.00 7500820.00</gml:posList></gml:LineString>',
  A: '<gml:Polygon gml:id="ID" srsName="urn:ogc:def:crs:EPSG::2178"><gml:exterior><gml:LinearRing><gml:posList>5788400 7500800 5788400 7500810 5788410 7500810 5788400 7500800</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>',
}
GEOMETRY.ML = `<gml:MultiCurve gml:id="M_ID" srsName="urn:ogc:def:crs:EPSG::2178"><gml:curveMember>${GEOMETRY.L}</gml:curveMember></gml:MultiCurve>`
GEOMETRY.MA = `<gml:MultiSurface gml:id="M_ID" srsName="urn:ogc:def:crs:EPSG::2178"><gml:surfaceMember>${GEOMETRY.A}</gml:surfaceMember></gml:MultiSurface>`
GEOMETRY['*'] = GEOMETRY.P

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const identity = (b: BaseName, n: number): Identity => ({ space: `PL.PZGiK.1234.${b}`, uuid: uuid(n), at: '2026-01-31T12:00:00' })

test('obiekt każdej klasy i każdego rodzaju przechodzi kontrolę według schematu', async ({ app, page }, info) => {
  const all = BASES.flatMap(kindsOf)
  // Każda klasa, której obiekt da się utworzyć, jest na liście.
  const made = new Set(all.map((k) => `${k.base} ${k.cls}`))
  for (const b of BASES)
    for (const [cls, c] of Object.entries(STANDARD[b].classes)) if (!c.abstract && !c.object && c.base) expect(made, cls).toContain(`${b} ${cls}`)
  const ids = all.map((k, n) => gmlId(identity(k.base, n)))
  const members = all.map((k, n) => {
    const s = STANDARD[k.base]
    const values: Values = starting(k)
    const sample = (type: string): Item => {
      const [kind, of] = type.split(':')
      if (kind === 'r') return { h: ids[all.findIndex((x) => x.base === k.base && allowed(s, of).includes(x.cls))] }
      if (kind === 'l') return { t: Object.keys(s.lists[of])[0] }
      if (kind === 'o') return { c: Object.fromEntries(fieldsOf(s, of).filter((g) => g[2]).map((g) => [g[0], sample(g[1]).t!])) }
      return { t: ({ i: '1', d: '1.5', m: '0.1234', b: 'true', D: '2026-01-31', t: '2026-01-31T12:00:00', x: 'https://example.com/a' } as Record<string, string>)[kind] ?? 'x & <y>' }
    }
    for (const name of lacking(s, k.cls, values)) {
      const f = fieldsOf(s, k.cls).find((x) => x[0] === name)!
      values[name] = Array.from({ length: f[2] }, () => sample(f[1]))
    }
    const at = fieldsOf(s, k.cls).find((f) => f[0] === 'geometria')?.[1].split(':')[1] ?? ''
    const xml = objectXml(s, k.cls, identity(k.base, n), values)
    const body = xml.replace(/^<w[^>]*>|<\/w>$/g, '').replace(`<${s.prefix}:geometria/>`, `<${s.prefix}:geometria>${(GEOMETRY[at] ?? '').replaceAll('ID', `g${n}`)}</${s.prefix}:geometria>`)
    return `<gml:featureMember>${body}</gml:featureMember>`
  })
  const spaces = BASES.map((b) => `xmlns:${STANDARD[b].prefix}="${STANDARD[b].namespace}"`).join(' ')
  const path = info.outputPath('wszystkie.gml')
  writeFileSync(path, `<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:gmd="http://www.isotc211.org/2005/gmd" ${spaces}>${members.join('\n')}</gml:FeatureCollection>`)
  await app.open()
  await page.getByLabel('GML 2021').check()
  await app.tab('Projekt')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Wczytaj warstwę', exact: true }).click()
  await (await chooser).setFiles(path)
  await app.layerTab('Kontrola')
  const section = page.getByRole('region', { name: 'Zgodność ze standardem 2021' })
  await section.getByRole('button', { name: 'Sprawdź według schematu' }).click()
  await expect(section).toContainText(/EGiB: sprawdzono obiektów \d+/)
  expect(await section.locator('details').allInnerTexts()).toEqual([])
  await expect(section).toContainText('bez błędów')
})

test('kody: wyszukiwanie rodzaju i obiekty z punktów', () => {
  const all = BASES.flatMap(kindsOf)
  expect(findKinds(all, 'otkj')[0]).toMatchObject({ cls: 'OT_Komunikacja', value: 'j', name: 'jezdnia' })
  expect(findKinds(all, 'wieza cisn').map((k) => k.code)).toEqual(['OTDC'])
  expect(all.find((k) => k.cls === 'GES_PrzewodKanalizacyjny')?.code).toBe('SUKP')
  expect(all.find((k) => k.cls === 'GES_UrzadzeniaSiecWodociagowa' && k.value === 'h')?.code).toBe('SUWH')
  const p = (code: string, x: number, y: number, h: number | null = null) => ({ id: `${x}`, x, y, h, code })
  const r = fromCodes([p('H', 1, 1, 100), p('W 1', 2, 1), p('W 2', 9, 9), p('w.1', 3, 1), p('B1', 0, 0), p('B 1', 0, 0), p('B 1', 0, 5), p('B 1', 5, 5), p('?', 1, 1)], { H: { kind: 'h', shape: 'Point' }, W: { kind: 'w', shape: 'LineString' }, B: { kind: 'b', shape: 'Polygon' } })
  expect(r.made.map((m) => [m.kind, JSON.parse(m.geojson).coordinates, m.h])).toEqual([
    ['h', [1, 1], 100],
    ['w', [[1, 2], [1, 3]], null],
    ['b', [[[0, 0], [5, 0], [5, 5], [0, 0]]], null],
  ])
  expect(r.short).toEqual(['W 2'])
})

const C: [number, number] = [7500800, 5788400]
const points = [
  { id: '1', x: 5788420, y: 7500780, h: 101.256, code: 'GR' },
  { id: '2', x: 5788410, y: 7500780, h: 101, code: 'SUWP 1' },
  { id: '3', x: 5788410, y: 7500820, h: 101, code: 'SUWP 1' },
  { id: '4', x: 5788380, y: 7500820, h: 101, code: 'SUWP 1' },
]
test('nowy plik: rysowanie, kody punktów, formularz, cofanie i zapis', async ({ app, page }) => {
  await app.open({ points }, App.view(...C, 0.25))
  await page.getByLabel('GML 2021').check()
  await (await app.layers()).getByRole('button', { name: 'Utwórz plik' }).click()
  const dialog = page.getByRole('dialog', { name: 'Nowa warstwa' })
  await dialog.getByLabel('Nazwa', { exact: true }).fill('pomiar')
  await dialog.getByLabel('Format zapisu').selectOption('gml')
  await dialog.getByRole('button', { name: 'Utwórz', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Kartowanie' })
  await expect(panel).toBeVisible()
  await expect(page.locator('.toast').filter({ hasText: 'nie ma obiektów' })).toHaveCount(0)
  // Karta mieści się w wąskim panelu.
  const [list, tab] = await Promise.all([page.getByRole('tablist', { name: 'Widok warstwy' }), page.getByRole('tab', { name: 'Kartowanie' })].map((l) => l.boundingBox()))
  expect(tab!.x + tab!.width).toBeLessThanOrEqual(list!.x + list!.width)
  const cut = await page.getByRole('tablist', { name: 'Widok warstwy' }).getByRole('tab').evaluateAll((all) => all.filter((t) => t.scrollWidth > t.clientWidth + 1).length)
  expect(cut).toBe(0)

  // Wieża ciśnień narysowana dwoma kliknięciami jako dwa punkty.
  await panel.getByLabel('Szukaj rodzaju obiektu').fill('OTDC')
  await panel.getByRole('button', { name: /wieza cisnien/ }).click()
  const draw = panel.getByRole('button', { name: 'Rysuj na mapie' })
  await expect(draw).toBeDisabled()
  await panel.getByLabel('Przestrzeń nazw').fill('PL.PZGiK.1234.BDOT500')
  await draw.click()
  await page.mouse.click(...(await app.at(C, [7500810, 5788430], 0.25)))
  await page.mouse.click(...(await app.at(C, [7500760, 5788390], 0.25)))
  await panel.getByRole('button', { name: 'Zakończ rysowanie' }).click()
  await app.layerTab('Warstwa')
  await expect(page.locator('.classes .n')).toHaveText('2')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.classes .n')).toHaveText('1')
  await page.keyboard.press('Control+Shift+z')
  await expect(page.locator('.classes .n')).toHaveText('2')

  // Kod znaku przypisuje się sam, własny wskazuje użytkownik; rzędna bierze wysokość punktu.
  await app.layerTab('Kartowanie')
  await panel.getByRole('button', { name: 'Zmień' }).click()
  await panel.getByLabel('Szukaj rodzaju obiektu').fill('rzedna naturalna')
  await panel.getByRole('button', { name: /rzedna naturalna/ }).click()
  await panel.getByText('Z kodów punktów').click()
  await expect(panel.getByRole('group', { name: 'SUWP' })).toContainText('przewod wodociagowy')
  await panel.getByRole('group', { name: 'GR' }).getByRole('button', { name: 'Przypisz wybrany' }).click()
  const make = panel.getByRole('button', { name: 'Utwórz obiekty z kodów' })
  await expect(make).toBeDisabled()
  await panel.getByPlaceholder('PL.PZGiK.1234.GESUT').fill('PL.PZGiK.1234.GESUT')
  await panel.getByPlaceholder('PL.PZGiK.1234.GESUT').press('Tab')
  await make.click()
  await app.toast('Dodano obiektów: 2.')

  await app.layerTab('Kontrola')
  const check = page.getByRole('region', { name: 'Zgodność ze standardem 2021' })
  await check.getByRole('button', { name: 'Sprawdź według schematu' }).click()
  await expect(check).toContainText('bez błędów')
  await expect(check).toContainText('GESUT: sprawdzono obiektów 1')
  await expect(check).toContainText('BDOT500: sprawdzono obiektów 3')

  // Pole, którego w pliku nie było, i zmiana ze słownika; potem cofnięcie jednej z nich.
  // Zaraz po rysowaniu mapa przez 1,5 s pomija kliknięcia (koniec dwukliku).
  await page.waitForTimeout(1500)
  await page.mouse.click(...(await app.at(C, [7500800, 5788410], 0.25)))
  await app.chooseFirst()
  await app.layerTab('Obiekt')
  const form = page.locator('.props')
  await expect(form).toContainText('GES_PrzewodWodociagowy')
  await page.screenshot({ path: '../target/kart1.png' })
  await form.getByText('Pola nieobowiązkowe').click()
  await form.getByLabel('srednica', { exact: true }).getByRole('textbox').fill('110')
  await form.getByLabel('srednica', { exact: true }).getByRole('textbox').press('Tab')
  await form.getByRole('combobox', { name: 'status' }).selectOption('p')
  await expect(page.getByRole('button', { name: /^Cofnij/ }).first()).toHaveAttribute('title', /atrybut status/)
  await page.keyboard.press('Control+z')
  await expect(form.getByRole('combobox', { name: 'status' })).toHaveValue('i')

  // Zmiany wracają po ponownym uruchomieniu i trafiają do pliku.
  await app.reload()
  await app.openLayer('pomiar.gml')
  await app.layerTab('Warstwa')
  await expect(page.locator('.classes li')).toHaveCount(3)
  const saved = (await app.save(() => page.getByRole('button', { name: 'Eksportuj GML' }).click())).bytes.toString('utf8')
  expect(saved).toContain('<ges:srednica>110</ges:srednica></ges:GES_PrzewodWodociagowy>')
  expect(saved).toContain('<ges:status>i</ges:status>')
  expect(saved).toContain('<ot:rzedna>101.26</ot:rzedna>')
  expect(saved).toContain('<gml:posList>5788410.00 7500780.00 5788410.00 7500820.00 5788380.00 7500820.00</gml:posList>')
  expect(saved.match(/<ot:OT_Budowle /g)).toHaveLength(2)
  // Jak w plikach z ośrodków: wersja w identyfikatorze to początek wersji obiektu.
  expect(saved).toMatch(/<ges:wersjaId>([^<]+)<\/ges:wersjaId>.*<ges:startWersjaObiekt>\1</)
  await page.screenshot({ path: '../target/kartowanie.png' })
})
